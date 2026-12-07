import XCTest
@testable import NailSpa

/// The invite code held from the link to the redeem (S6.3, ux-design §4.1,
/// ADR 0109): which stages wait, which redeem and which drop it; what stands
/// in front of the stage's screen meanwhile; and what each answer leaves.
final class InviteFlowStateTests: XCTestCase {
    private let code = "DEVINVITE0000000000000"

    // MARK: - Which stage redeems

    /// Sign-in and terms come first (architecture §2.5); every stage
    /// after them redeems, including a requester's (a declined requester may
    /// still be invited) and a member's, which the server answers as a no-op.
    func testTheCodeWaitsThroughOnboardingAndRedeemsAfterTerms() {
        XCTAssertEqual(InviteFlow.step(for: .needsTerms), .wait)
        XCTAssertEqual(InviteFlow.step(for: .unknown), .wait)
        XCTAssertEqual(InviteFlow.step(for: .needsDoor), .redeem)
        XCTAssertEqual(InviteFlow.step(for: .requestPending), .redeem)
        XCTAssertEqual(InviteFlow.step(for: .requestDeclined), .redeem)
        XCTAssertEqual(InviteFlow.step(for: .active), .redeem)
        // The server refuses a removed member before it reads the code
        // (requireSignedIn, ADR 0074): nothing is sent, and the refusal is
        // shown as it is to a declined requester (review of #140).
        XCTAssertEqual(InviteFlow.step(for: .removed), .refuse)
    }

    /// Declined and removed people are on the closed screen: the redeem's
    /// wait, its refusal and its retry must show there too (review of #140).
    func testOnTheClosedScreenTheRedeemRefusalAndRetryShow() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.continuePastLanding()
        XCTAssertEqual(flow.landing(on: .closed), .redeeming)
        _ = flow.startRedeem()
        XCTAssertEqual(flow.landing(on: .closed), .redeeming)
        flow.failed()
        XCTAssertEqual(flow.landing(on: .closed), .retry)
        _ = flow.startRedeem()
        flow.refused()
        XCTAssertEqual(flow.landing(on: .closed), .notValid)
        flow.continuePastLanding()
        XCTAssertNil(flow.landing(on: .closed))
    }

    func testOnlyAHeldCodeNotAlreadyRedeemingIsRedeemed() {
        var flow = InviteFlow()
        XCTAssertFalse(flow.shouldRedeem(at: .needsDoor), "nothing held")
        flow.hold(code)
        XCTAssertFalse(flow.shouldRedeem(at: .needsTerms))
        XCTAssertTrue(flow.shouldRedeem(at: .needsDoor))
        XCTAssertEqual(flow.startRedeem(), code)
        XCTAssertFalse(flow.shouldRedeem(at: .needsDoor), "a second refresh must not redeem twice")
        XCTAssertNil(flow.startRedeem())
    }

    // MARK: - The landing (ux-design §4.1)

    func testTheLandingNamesTheInviterOnceThePreviewSaysValid() {
        var flow = InviteFlow()
        flow.hold(code)
        XCTAssertEqual(flow.landing(on: .terms), .checking)
        flow.previewed(InvitePreview(valid: true, inviterFirstName: "Kara"))
        XCTAssertEqual(flow.landing(on: .signIn), .invited(inviterFirstName: "Kara"))
        XCTAssertEqual(flow.landing(on: .terms), .invited(inviterFirstName: "Kara"))
        XCTAssertEqual(flow.landing(on: .terms), .invited(inviterFirstName: "Kara"))
    }

    func testContinuingShowsTheStageScreenButKeepsTheCode() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.previewed(InvitePreview(valid: true, inviterFirstName: "Kara"))
        flow.continuePastLanding()
        XCTAssertNil(flow.landing(on: .terms))
        XCTAssertNil(flow.landing(on: .terms))
        XCTAssertEqual(flow.code, code)
    }

    /// Expired, used, revoked and unknown codes all preview the same
    /// `{valid:false}` (ADR 0037): one copy, and continuing drops the code so
    /// the person reaches the join form with nothing to redeem.
    func testAnUnusableLinkSaysSoAndContinuingDropsIt() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.previewed(InvitePreview(valid: false, inviterFirstName: nil))
        XCTAssertEqual(flow.landing(on: .terms), .notValid)
        flow.continuePastLanding()
        XCTAssertNil(flow.code)
        XCTAssertNil(flow.landing(on: .terms))
        XCTAssertFalse(flow.shouldRedeem(at: .needsDoor))
    }

    /// The preview is only what the landing says; the redeem is the check.
    /// A preview that could not be made (offline, 429) keeps the code and
    /// names nobody.
    func testAPreviewThatFailsStillHoldsTheCode() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.previewUnavailable()
        XCTAssertEqual(flow.landing(on: .terms), .invited(inviterFirstName: nil))
        XCTAssertEqual(flow.code, code)
    }

    /// From the door on, the code is about to be redeemed: the join form must
    /// not flash up first.
    func testPastTermsTheLandingIsTheRedeemNotTheJoinForm() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.continuePastLanding()
        XCTAssertEqual(flow.landing(on: .join), .redeeming)
        XCTAssertEqual(flow.landing(on: .requestSent), .redeeming)
        _ = flow.startRedeem()
        XCTAssertEqual(flow.landing(on: .join), .redeeming)
        XCTAssertNil(flow.landing(on: .client(tabs: [.visit])), "a member's no-op redeem shows nothing")
    }

    // MARK: - Outcomes

    func testAdmittedClearsTheCodeAndWelcomesANewMember() {
        var flow = InviteFlow()
        flow.hold(code)
        _ = flow.startRedeem()
        flow.admitted(wasMember: false)
        XCTAssertNil(flow.code)
        XCTAssertTrue(flow.showsWelcome)
        XCTAssertNil(flow.landing(on: .client(tabs: [.visit])))
        flow.dismissWelcome()
        XCTAssertFalse(flow.showsWelcome)
    }

    /// ux-design §4.1: "Already a member: skip straight to home."
    func testAnExistingMemberIsNotWelcomedAgain() {
        var flow = InviteFlow()
        flow.hold(code)
        _ = flow.startRedeem()
        flow.admitted(wasMember: true)
        XCTAssertNil(flow.code)
        XCTAssertFalse(flow.showsWelcome)
    }

    /// `403 invite_not_valid` (including a link someone else used first,
    /// known only at the redeem): the same copy as the landing, then the join form.
    func testARefusedRedeemShowsTheGenericCopyUntilContinued() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.previewed(InvitePreview(valid: true, inviterFirstName: "Kara"))
        flow.continuePastLanding()
        _ = flow.startRedeem()
        flow.refused()
        XCTAssertNil(flow.code)
        XCTAssertEqual(flow.landing(on: .join), .notValid)
        flow.continuePastLanding()
        XCTAssertNil(flow.landing(on: .join))
    }

    /// Offline at the redeem: the code is kept and the person can try again.
    func testARedeemThatFailsCanBeRetried() {
        var flow = InviteFlow()
        flow.hold(code)
        _ = flow.startRedeem()
        flow.failed()
        XCTAssertEqual(flow.code, code)
        XCTAssertEqual(flow.landing(on: .join), .retry)
        XCTAssertTrue(flow.shouldRedeem(at: .needsDoor))
        XCTAssertEqual(flow.startRedeem(), code)
        XCTAssertEqual(flow.landing(on: .join), .redeeming)
    }

    /// `409 needs_terms`: the stage moved back under us. The
    /// code waits for the steps to be done again.
    func testAnInterruptedRedeemWaitsAgain() {
        var flow = InviteFlow()
        flow.hold(code)
        _ = flow.startRedeem()
        flow.interrupted()
        XCTAssertEqual(flow.code, code)
        XCTAssertFalse(flow.shouldRedeem(at: .needsTerms))
        XCTAssertTrue(flow.shouldRedeem(at: .needsDoor))
    }

    /// A second link replaces the first: the newest is the one tapped.
    func testANewLinkReplacesTheHeldOne() {
        var flow = InviteFlow()
        flow.hold(code)
        flow.previewed(InvitePreview(valid: false, inviterFirstName: nil))
        flow.hold("OTHERCODE")
        XCTAssertEqual(flow.code, "OTHERCODE")
        XCTAssertEqual(flow.landing(on: .terms), .checking)
    }

    /// A preview answer for a code no longer held is ignored.
    func testALatePreviewForAnotherCodeIsIgnored() {
        var flow = InviteFlow()
        flow.hold("OTHERCODE")
        flow.previewed(InvitePreview(valid: false, inviterFirstName: nil), for: code)
        XCTAssertEqual(flow.landing(on: .terms), .checking)
    }

    // MARK: - Copy

    func testTheLandingTitle() {
        XCTAssertEqual(InviteFlow.title(inviterFirstName: "Kara"), "Kara invited you to book with Yoyo.")
        XCTAssertEqual(InviteFlow.title(inviterFirstName: nil), "You're invited to book with Yoyo.")
        XCTAssertEqual(InviteFlow.title(inviterFirstName: "  "), "You're invited to book with Yoyo.")
    }
}

/// The held code through real stage changes: AppState with the transport
/// stubbed, as the app runs it.
@MainActor
final class InviteRedeemStateTests: XCTestCase {
    private var store: InMemoryTokenStore!
    private var state: AppState!
    private let routes = StubRoutes()
    private let code = "DEVINVITE0000000000000"

    private func me(_ stage: String) -> String {
        #"{"id":"persona_newcomer","name":"Nina Park","role":"CLIENT","stage":"\#(stage)","canInvite":false,"termsVersionRequired":1,"isDemo":false}"#
    }

    override func setUp() async throws {
        try await super.setUp()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        store = InMemoryTokenStore(token: "tok")
        state = AppState(
            baseURL: URL(string: "http://localhost:3000")!, tokenStore: store, session: URLSession(configuration: config),
            push: FakePushSystem(), deviceTokens: InMemoryDeviceTokenStore()
        )
        let routes = routes
        StubURLProtocol.handler = { request in
            let (status, body) = routes[StubRoutes.key(request)] ?? (404, #"{"error":"not_found"}"#)
            return (status, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        StubURLProtocol.handler = nil
        StubURLProtocol.recorded = []
        try await super.tearDown()
    }

    private var calls: [String] { StubURLProtocol.recorded.map(StubRoutes.key) }

    func testAHeldCodeIsRedeemedOnceTheStageReachesTheDoorAndMeIsReloaded() async {
        routes["GET /api/v1/me"] = (200, me("needs_terms"))
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        await state.start()
        await state.holdInvite(code)

        XCTAssertEqual(state.pendingInviteCode, code)
        XCTAssertEqual(state.inviteLanding, .invited(inviterFirstName: "Kara"))
        XCTAssertFalse(calls.contains("POST /api/v1/invites/redeem"), "redeemed before the terms")

        // Past the landing, still at the terms: each step reloads /me (ADR 0032).
        state.continuePastInvite()
        routes["GET /api/v1/me"] = (200, me("needs_terms"))
        await state.refresh()
        XCTAssertFalse(calls.contains("POST /api/v1/invites/redeem"), "redeemed before terms")

        routes["GET /api/v1/me"] = (200, me("needs_door"))
        routes["POST /api/v1/invites/redeem"] = (200, #"{"stage":"active","me":\#(me("active"))}"#)
        // What /me says after the redeem.
        let redeemed = me("active")
        StubURLProtocol.handler = { [routes] request in
            let key = StubRoutes.key(request)
            if key == "POST /api/v1/invites/redeem" { routes["GET /api/v1/me"] = (200, redeemed) }
            let (status, body) = routes[key] ?? (404, "")
            return (status, Data(body.utf8))
        }
        await state.refresh()

        XCTAssertEqual(calls.filter { $0 == "POST /api/v1/invites/redeem" }.count, 1)
        let redeem = StubURLProtocol.recorded.last { StubRoutes.key($0) == "POST /api/v1/invites/redeem" }
        XCTAssertEqual(redeem.flatMap(Self.body)?["code"] as? String, code)
        XCTAssertEqual(calls.last, "GET /api/v1/me", "me is reloaded after the redeem")
        XCTAssertEqual(state.me?.stage, .active)
        XCTAssertNil(state.pendingInviteCode)
        XCTAssertTrue(state.invite.showsWelcome)
        XCTAssertNil(state.inviteLanding)
    }

    func testALinkOpenedAtTheDoorRedeemsAtOnce() async {
        routes["GET /api/v1/me"] = (200, me("needs_door"))
        routes["POST /api/v1/invites/redeem"] = (403, #"{"error":"invite_not_valid","message":"This invite link isn't working. Ask your friend to send you a new one."}"#)
        await state.start()
        await state.holdInvite(code)

        XCTAssertTrue(calls.contains("POST /api/v1/invites/redeem"))
        XCTAssertNil(state.pendingInviteCode)
        XCTAssertEqual(state.inviteLanding, .notValid)
        XCTAssertEqual(ErrorCopy.inviteNotValid, "This invite link isn't working. Ask your friend to send you a new one.")
    }

    func testAMemberOpeningALinkGoesStraightHome() async {
        routes["GET /api/v1/me"] = (200, me("active"))
        routes["POST /api/v1/invites/redeem"] = (200, #"{"stage":"active","me":\#(me("active"))}"#)
        await state.start()
        await state.holdInvite(code)

        XCTAssertTrue(calls.contains("POST /api/v1/invites/redeem"))
        XCTAssertNil(state.pendingInviteCode)
        XCTAssertFalse(state.invite.showsWelcome)
        XCTAssertNil(state.inviteLanding)
    }

    /// Signed out: the preview needs no session, and nothing is redeemed.
    func testSignedOutTheLinkIsPreviewedWithoutASession() async {
        store.clear()
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":false}"#)
        await state.start()
        await state.holdInvite(code)

        let preview = StubURLProtocol.recorded.last
        XCTAssertEqual(preview.map(StubRoutes.key), "POST /api/v1/invites/preview")
        XCTAssertNil(preview?.value(forHTTPHeaderField: "Authorization"))
        XCTAssertEqual(state.inviteLanding, .notValid)
    }

    // MARK: - Sign in with Apple from the landing (ux-design §4.1, #144)

    private func appleReply(_ stage: String) -> String {
        #"{"token":"sess-new","expires":"2027-01-03T12:00:00.000Z","me":\#(me(stage))}"#
    }

    private func appleCredential() -> AppleCredential {
        AppleCredential(identityToken: Data("a.b.c".utf8), authorizationCode: Data("c0de".utf8), fullName: nil)
    }

    /// The landing's Sign in with Apple is its "Continue": the next step
    /// shows, not the landing again, and the code is still held.
    func testSigningInWithAppleFromTheLandingContinuesPastIt() async {
        store.clear()
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        routes["POST /api/v1/auth/apple"] = (200, appleReply("needs_terms"))
        await state.start()
        await state.holdInvite(code)
        XCTAssertEqual(state.inviteLanding, .invited(inviterFirstName: "Kara"))

        await AppleSignInModel(appState: state).finish(.success(appleCredential()))

        XCTAssertEqual(state.screen, .terms)
        XCTAssertNil(state.inviteLanding, "the landing came back after signing in")
        XCTAssertEqual(state.pendingInviteCode, code)
    }

    /// Only a sign-in from the signed-out landing is its "Continue". Signing
    /// in again while already signed in (a dev relaunch, a second account)
    /// must not drop an unusable link's message before it was read: seen in
    /// the UI run, where opening a link re-ran the Debug Apple sign-in.
    func testSigningInAgainWhileSignedInLeavesTheLandingAlone() async {
        routes["GET /api/v1/me"] = (200, me("needs_terms"))
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":false}"#)
        routes["POST /api/v1/auth/apple"] = (200, appleReply("needs_terms"))
        await state.start()
        await state.holdInvite(code)
        XCTAssertEqual(state.inviteLanding, .notValid)

        await AppleSignInModel(appState: state).finish(.success(appleCredential()))

        XCTAssertEqual(state.inviteLanding, .notValid, "the message went before it was read")
    }

    /// Someone already past terms (a pending or declined requester signing
    /// in again) redeems straight away, then `/me` is reloaded.
    func testSigningInWithApplePastOnboardingRedeemsTheHeldCode() async {
        store.clear()
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        routes["POST /api/v1/auth/apple"] = (200, appleReply("request_pending"))
        routes["POST /api/v1/invites/redeem"] = (200, #"{"stage":"active","me":\#(me("active"))}"#)
        routes["GET /api/v1/me"] = (200, me("active"))
        await state.start()
        await state.holdInvite(code)

        await AppleSignInModel(appState: state).finish(.success(appleCredential()))

        XCTAssertTrue(calls.contains("POST /api/v1/invites/redeem"), "the held code was not redeemed")
        XCTAssertEqual(state.me?.stage, .active)
        XCTAssertTrue(state.invite.showsWelcome)
        XCTAssertNil(state.pendingInviteCode)
    }

    // MARK: - 409 needs_name (S3, #147)

    /// Redeem answers `409 needs_terms`, then `409 needs_name` for a caller
    /// with no usable name. Like needs_terms, that is "not yet", not "this
    /// link isn't working": the code waits, nothing loops, and the redeem
    /// runs again once the stage moves on.
    func testARedeemThatNeedsANameWaitsAndRunsAgainLater() async {
        routes["GET /api/v1/me"] = (200, me("needs_door"))
        routes["POST /api/v1/invites/redeem"] = (409, #"{"error":"needs_name"}"#)
        await state.start()
        // /me answered the door, but by the redeem the server wants a name:
        // after the 409 it says the person is back at terms.
        StubURLProtocol.handler = { [routes, me] request in
            let key = StubRoutes.key(request)
            if key == "POST /api/v1/invites/redeem" { routes["GET /api/v1/me"] = (200, me("needs_terms")) }
            let (status, body) = routes[key] ?? (404, "")
            return (status, Data(body.utf8))
        }
        await state.holdInvite(code)

        XCTAssertEqual(calls.filter { $0 == "POST /api/v1/invites/redeem" }.count, 1, "the redeem looped")
        XCTAssertEqual(state.pendingInviteCode, code, "the code was dropped")
        XCTAssertNotEqual(state.inviteLanding, .notValid, "a missing name read as an unusable link")
        XCTAssertNil(state.inviteLanding, "the terms screen should show, for the name")
        XCTAssertEqual(state.screen, .terms)

        // Name given and terms accepted: the next /me load redeems.
        routes["GET /api/v1/me"] = (200, me("needs_door"))
        routes["POST /api/v1/invites/redeem"] = (200, #"{"stage":"active","me":\#(me("active"))}"#)
        StubURLProtocol.handler = { [routes, me] request in
            let key = StubRoutes.key(request)
            if key == "POST /api/v1/invites/redeem" { routes["GET /api/v1/me"] = (200, me("active")) }
            let (status, body) = routes[key] ?? (404, "")
            return (status, Data(body.utf8))
        }
        await state.refresh()

        XCTAssertEqual(calls.filter { $0 == "POST /api/v1/invites/redeem" }.count, 2)
        XCTAssertEqual(state.me?.stage, .active)
        XCTAssertTrue(state.invite.showsWelcome)
    }

    /// `needs_name` while /me still says the door: a row that accepted the
    /// terms before they needed a name (I2, ADR 0110). Not a Try again that
    /// can only fail again: the person is sent to the name field on the
    /// terms screen, the code waits, and once the name is saved and the
    /// terms accepted the redeem runs and welcomes them.
    func testANeedsNameAtTheDoorAsksForTheNameThenRedeems() async {
        routes["GET /api/v1/me"] = (200, me("needs_door"))
        routes["POST /api/v1/invites/redeem"] = (409, #"{"error":"needs_name"}"#)
        await state.start()
        await state.holdInvite(code)

        XCTAssertEqual(calls.filter { $0 == "POST /api/v1/invites/redeem" }.count, 1, "the redeem looped")
        XCTAssertEqual(state.pendingInviteCode, code, "the code was dropped")
        XCTAssertNil(state.inviteLanding, "the name field should show, not a landing")
        XCTAssertEqual(state.screen, .terms)
        XCTAssertTrue(state.termsAsksName)

        // Name saved and terms accepted (TermsModel), then finishedTerms.
        routes["POST /api/v1/invites/redeem"] = (200, #"{"stage":"active","me":\#(me("active"))}"#)
        StubURLProtocol.handler = { [routes, me] request in
            let key = StubRoutes.key(request)
            if key == "POST /api/v1/invites/redeem" { routes["GET /api/v1/me"] = (200, me("active")) }
            let (status, body) = routes[key] ?? (404, "")
            return (status, Data(body.utf8))
        }
        await state.finishedTerms()

        XCTAssertEqual(calls.filter { $0 == "POST /api/v1/invites/redeem" }.count, 2)
        XCTAssertNil(state.nameRequest)
        XCTAssertEqual(state.me?.stage, .active)
        XCTAssertTrue(state.invite.showsWelcome)
    }

    // MARK: - Declined and removed (review of #140)

    private let notValidBody = #"{"error":"invite_not_valid","message":"This invite link isn't working. Ask your friend to send you a new one."}"#

    /// A declined requester may still be invited (architecture §5.3), so the
    /// code is redeemed; a refusal must show, on the closed screen too.
    func testADeclinedRequesterWithAnUnusableLinkIsToldSo() async {
        routes["GET /api/v1/me"] = (200, me("request_declined"))
        routes["POST /api/v1/invites/redeem"] = (403, notValidBody)
        await state.start()
        await state.holdInvite(code)

        XCTAssertEqual(state.screen, .closed)
        XCTAssertTrue(calls.contains("POST /api/v1/invites/redeem"))
        XCTAssertEqual(state.inviteLanding, .notValid)
    }

    func testADeclinedRequesterOfflineCanTryAgain() async {
        routes["GET /api/v1/me"] = (200, me("request_declined"))
        routes["POST /api/v1/invites/redeem"] = (502, "<html>bad gateway</html>")
        await state.start()
        await state.holdInvite(code)

        XCTAssertEqual(state.inviteLanding, .retry)
        XCTAssertEqual(state.pendingInviteCode, code)
    }

    /// The server would refuse a removed member before reading the code, so
    /// nothing is sent; the screen is the declined requester's, exactly
    /// (ux-design §3.1: blocked users see the same as declined).
    func testARemovedPersonHoldingALinkSeesWhatADeclinedOneSees() async {
        routes["GET /api/v1/me"] = (200, me("removed"))
        await state.start()
        await state.holdInvite(code)

        XCTAssertFalse(calls.contains("POST /api/v1/invites/redeem"), "a removed member's redeem was sent")
        XCTAssertFalse(calls.contains("POST /api/v1/invites/preview"), "a removed member's preview was sent")
        XCTAssertEqual(state.screen, .closed)
        XCTAssertEqual(state.inviteLanding, .notValid)
        XCTAssertEqual(state.invite, declinedAfterARefusal(), "removed and declined differ")
    }

    /// A code held from before sign-in, for someone who turns out removed.
    func testARemovedPersonWhoSignsInWithAHeldLinkIsToldSo() async {
        store.clear()
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        await state.start()
        await state.holdInvite(code)
        routes["GET /api/v1/me"] = (200, me("removed"))
        await state.signIn(token: "tok2")

        XCTAssertFalse(calls.contains("POST /api/v1/invites/redeem"))
        XCTAssertEqual(state.inviteLanding, .notValid)
    }

    private func declinedAfterARefusal() -> InviteFlow {
        var flow = InviteFlow()
        flow.hold(code)
        _ = flow.startRedeem()
        flow.refused()
        return flow
    }

    // MARK: - A 401 is a sign-out too (review of #140)

    func testASessionThatDiesOnMeForgetsTheCode() async {
        routes["GET /api/v1/me"] = (200, me("needs_terms"))
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        await state.start()
        await state.holdInvite(code)

        routes["GET /api/v1/me"] = (401, #"{"error":"unauthorized"}"#)
        await state.refresh()

        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertNil(state.pendingInviteCode)
        XCTAssertNil(state.inviteLanding)
    }

    func testASessionThatDiesOnAnyCallForgetsTheCode() async throws {
        routes["GET /api/v1/me"] = (200, me("needs_terms"))
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        await state.start()
        await state.holdInvite(code)

        routes["GET /api/v1/terms"] = (401, #"{"error":"unauthorized"}"#)
        _ = try? await state.api.terms()

        XCTAssertEqual(state.phase, .signedOut)
        XCTAssertNil(state.pendingInviteCode)
    }

    /// Whoever signs in next on this phone is not handed the last person's code.
    func testSigningOutForgetsTheCode() async {
        routes["GET /api/v1/me"] = (200, me("needs_terms"))
        routes["POST /api/v1/invites/preview"] = (200, #"{"valid":true,"inviterFirstName":"Kara"}"#)
        routes["POST /api/v1/auth/signout"] = (200, #"{"ok":true}"#)
        await state.start()
        await state.holdInvite(code)
        await state.signOut()
        XCTAssertNil(state.pendingInviteCode)
        XCTAssertNil(state.inviteLanding)
    }

    private static func body(_ request: URLRequest) -> [String: Any]? {
        guard let data = request.httpBody ?? request.httpBodyStream.map(readAll) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    private static func readAll(_ stream: InputStream) -> Data {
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
}
