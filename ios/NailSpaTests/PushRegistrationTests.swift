import XCTest
@testable import NailSpa

/// Stands in for iOS's notification center and APNs registration: what the
/// permission is, what the person answers when asked, and the token APNs
/// hands back. Never shows a prompt, so a test can't hang on one.
@MainActor
final class FakePushSystem: PushSystem {
    var status: PushPermission
    /// What the person taps on the prompt.
    var answer: PushPermission
    /// What APNs hands back when asked; nil: nothing arrives.
    var token: Data?
    private(set) var asked = 0
    private(set) var registrations = 0
    var onToken: ((Data) -> Void)?

    init(status: PushPermission = .denied, answer: PushPermission = .denied, token: Data? = nil) {
        self.status = status
        self.answer = answer
        self.token = token
    }

    func permission() async -> PushPermission { status }

    func requestPermission() async {
        asked += 1
        if status == .notDetermined { status = answer }
    }

    func registerForRemoteNotifications() {
        registrations += 1
        if let token { onToken?(token) }
    }
}

/// Holds a fake server call open until the test lets it go, so a test can
/// act while the call is in flight.
@MainActor
final class Gate {
    private var waiter: CheckedContinuation<Void, Never>?
    private var isOpen = false

    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiter = $0 }
    }

    /// Returns once a call is held at `wait()`.
    func untilWaiting() async {
        var tries = 0
        while waiter == nil, tries < 1000 {
            await Task.yield()
            tries += 1
        }
        precondition(waiter != nil, "nothing reached the gate")
    }

    func open() {
        isOpen = true
        waiter?.resume()
        waiter = nil
    }
}

/// Device registration and the permission ask (ADR 0110 Q8, ADR 0112,
/// ux-design §4.1, §4.2, §5): when the app asks, what it tells the server,
/// and when the "Notifications are off" banner shows.
@MainActor
final class PushRegistrationTests: XCTestCase {
    private enum Call: Equatable {
        case register(String, APNsEnvironment)
        case unregister(String)
    }

    private var calls: [Call] = []
    private let tokenBytes = Data([0x0a, 0xbc, 0xde, 0xf0] + Array(repeating: 0x11, count: 28))
    private var tokenHex: String { "0abcdef0" + String(repeating: "11", count: 28) }

    private func registration(
        _ system: FakePushSystem, environment: APNsEnvironment = .sandbox,
        tokens: DeviceTokenStoring = InMemoryDeviceTokenStore()
    ) -> PushRegistration {
        PushRegistration(
            system: system,
            environment: environment,
            tokens: tokens,
            register: { [weak self] token, env in self?.calls.append(.register(token, env)) },
            unregister: { [weak self] token in self?.calls.append(.unregister(token)) }
        )
    }

    // MARK: - The token and its environment

    func testTheTokenIsSentAsLowercaseHex() {
        XCTAssertEqual(DeviceToken.hex(Data([0x00, 0x0f, 0xa0, 0xff])), "000fa0ff")
    }

    /// The token's APNs host follows the aps-environment entitlement, which
    /// is the build configuration's APS_ENVIRONMENT (ADR 0112).
    func testTheEnvironmentFollowsTheEntitlement() {
        XCTAssertEqual(APNsEnvironment(entitlement: "development"), .sandbox)
        XCTAssertEqual(APNsEnvironment(entitlement: "production"), .production)
        // Unexpanded or missing: the server's own default, production.
        XCTAssertEqual(APNsEnvironment(entitlement: "$(APS_ENVIRONMENT)"), .production)
        XCTAssertEqual(APNsEnvironment(entitlement: nil), .production)
    }

    #if DEBUG
    /// The tests run in a Debug build, whose entitlement is `development`.
    func testADebugBuildReportsSandbox() {
        XCTAssertEqual(APNsEnvironment.current, .sandbox)
    }
    #endif

    // MARK: - When the app asks (never at first launch)

    func testItNeverAsksBeforeTheJoinRequestOrAdmission() {
        for stage in [Stage.needsTerms, .needsDoor, .requestDeclined, .removed, .unknown] {
            XCTAssertFalse(PushPolicy.shouldAsk(stage: stage, permission: .notDetermined), "\(stage)")
        }
        XCTAssertFalse(PushPolicy.shouldAsk(stage: nil, permission: .notDetermined), "signed out")
    }

    /// After a join request, so the approval or decline reaches them, and
    /// after admission (an invite redeemed or a request approved).
    func testItAsksOnceThePersonHasRequestedOrBeenAdmitted() {
        XCTAssertTrue(PushPolicy.shouldAsk(stage: .requestPending, permission: .notDetermined))
        XCTAssertTrue(PushPolicy.shouldAsk(stage: .active, permission: .notDetermined))
    }

    func testItNeverAsksTwice() {
        XCTAssertFalse(PushPolicy.shouldAsk(stage: .active, permission: .denied))
        XCTAssertFalse(PushPolicy.shouldAsk(stage: .active, permission: .authorized))
    }

    func testSignedOutItNeitherAsksNorRegisters() async {
        let system = FakePushSystem(status: .notDetermined, token: tokenBytes)
        let push = registration(system)
        push.update(stage: nil)
        await push.settled()
        XCTAssertEqual(system.asked, 0)
        XCTAssertEqual(system.registrations, 0)
        XCTAssertEqual(calls, [])
    }

    func testOnTheTermsScreenItDoesNotAsk() async {
        let system = FakePushSystem(status: .notDetermined, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .needsTerms)
        await push.settled()
        XCTAssertEqual(system.asked, 0)
        XCTAssertEqual(calls, [])
    }

    func testAdmittedItAsksAndRegistersWhenAllowed() async {
        let system = FakePushSystem(status: .notDetermined, answer: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(system.asked, 1)
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox)])
        XCTAssertEqual(push.permission, .authorized)
        XCTAssertFalse(push.showsOffBanner)
    }

    func testAJoinRequestAsks() async {
        let system = FakePushSystem(status: .notDetermined, answer: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .requestPending)
        await push.settled()
        XCTAssertEqual(system.asked, 1)
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox)])
    }

    /// The first booking asks too if, somehow, admission didn't.
    func testTheFirstBookingAsksIfNotYetAsked() async {
        let system = FakePushSystem(status: .notDetermined, answer: .denied)
        let push = registration(system)
        push.askIfNeeded()
        await push.settled()
        XCTAssertEqual(system.asked, 0, "signed out: never")

        push.sessionStarted()
        system.status = .authorized
        push.update(stage: .active)
        await push.settled()
        system.status = .notDetermined
        push.askIfNeeded()
        await push.settled()
        XCTAssertEqual(system.asked, 1)
        push.askIfNeeded()
        await push.settled()
        XCTAssertEqual(system.asked, 1, "answered: not again")
    }

    // MARK: - Registration

    func testAProductionBuildRegistersAsProduction() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let push = registration(system, environment: .production)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(calls, [.register(tokenHex, .production)])
    }

    /// A token that arrives later (APNs answers when it answers) is sent then.
    func testATokenThatArrivesLaterIsSent() async {
        let system = FakePushSystem(status: .authorized)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(calls, [])

        push.received(token: tokenBytes)
        await push.settled()
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox)])
        XCTAssertEqual(push.deviceToken, tokenHex)
    }

    /// Once per session and token: a reload of /me or a return from the
    /// background sends nothing new.
    func testItRegistersOncePerSession() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .active)
        push.update(stage: .active)
        push.refresh()
        await push.settled()
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox)])
    }

    /// Another account on this phone: the token moves to it ("phone wins",
    /// ADR 0112), so it is sent again for the new session (#48).
    func testANewSessionRegistersAgain() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        push.sessionEnded()
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox), .register(tokenHex, .sandbox)])
    }

    /// #161: A's registration is still in flight when A signs out and B signs
    /// in. Its answer must not count as telling the server about B, or B's
    /// registration is skipped and the token stays on A until next launch.
    func testARegistrationInFlightAcrossAnAccountSwitchDoesNotSkipTheNextOne() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let gate = Gate()
        var sent: [String] = []
        var session = "A"
        let push = PushRegistration(
            system: system, environment: .sandbox, tokens: InMemoryDeviceTokenStore(),
            register: { _, _ in
                let who = session
                if who == "A" { await gate.wait() }
                sent.append(who)
            },
            unregister: { _ in }
        )
        push.sessionStarted()
        push.update(stage: .active)
        await gate.untilWaiting()

        // A signs out and B signs in while A's call is still out.
        push.sessionEnded()
        session = "B"
        push.sessionStarted()
        push.update(stage: .active)
        gate.open()
        await push.settled()

        XCTAssertEqual(sent, ["A", "B"])
    }

    // MARK: - The token kept on the phone (#161)

    /// Review of #165: a token reissued and registered while sign-out was out
    /// is not the one the server removed, so it stays kept.
    func testAConfirmedSignOutKeepsATokenItDidNotSend() {
        let tokens = InMemoryDeviceTokenStore(token: tokenHex)
        let push = registration(FakePushSystem(status: .authorized), tokens: tokens)
        push.signOutConfirmed(sent: "00ff00ff")
        XCTAssertEqual(tokens.token, tokenHex)
        push.signOutConfirmed(sent: nil)
        XCTAssertEqual(tokens.token, tokenHex, "a bare sign-out removed nothing")
    }

    /// What sign-out needs to take the phone off the account outlives the
    /// launch: a registered token is kept.
    func testARegisteredTokenIsKeptOnThePhone() async {
        let tokens = InMemoryDeviceTokenStore()
        let push = registration(FakePushSystem(status: .authorized, token: tokenBytes), tokens: tokens)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(tokens.token, tokenHex)
    }

    /// Sign-out before APNs answers in this launch still names the token the
    /// server has for this phone.
    func testBeforeAPNsAnswersTheKeptTokenIsTheOneSignOutSends() async {
        let push = registration(FakePushSystem(status: .authorized), tokens: InMemoryDeviceTokenStore(token: tokenHex))
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(calls, [], "no token from APNs yet, so nothing is registered")
        XCTAssertEqual(push.deviceToken, tokenHex)
    }

    /// The token APNs hands over this launch wins over a kept one: iOS may
    /// have reissued it.
    func testThisLaunchsTokenReplacesTheKeptOne() async {
        let tokens = InMemoryDeviceTokenStore(token: "00ff")
        let push = registration(FakePushSystem(status: .authorized, token: tokenBytes), tokens: tokens)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(push.deviceToken, tokenHex)
        XCTAssertEqual(tokens.token, tokenHex)
    }

    /// A registration the server didn't take put nothing on the account.
    func testAFailedRegistrationKeepsNothing() async {
        let tokens = InMemoryDeviceTokenStore()
        let push = PushRegistration(
            system: FakePushSystem(status: .authorized, token: tokenBytes), environment: .sandbox, tokens: tokens,
            register: { _, _ in throw APIError.badStatus(502) }, unregister: { _ in }
        )
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertNil(tokens.token)
    }

    /// Turned off, the server deleted the token: nothing is left to take off.
    func testAnUnregisteredTokenIsForgotten() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let tokens = InMemoryDeviceTokenStore()
        let push = registration(system, tokens: tokens)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        system.status = .denied
        push.refresh()
        await push.settled()
        XCTAssertNil(tokens.token)
    }

    /// The server confirmed the sign-out that carried it: the token is on no
    /// account now.
    func testAConfirmedSignOutForgetsTheKeptToken() async {
        let tokens = InMemoryDeviceTokenStore()
        let push = registration(FakePushSystem(status: .authorized, token: tokenBytes), tokens: tokens)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        push.signOutConfirmed(sent: tokenHex)
        push.sessionEnded()
        XCTAssertNil(tokens.token)
    }

    /// A requester or newcomer gets their approval or decline push too, if
    /// this phone already allows notifications.
    func testAnyStageButRemovedRegistersWhenAllowed() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .needsDoor)
        await push.settled()
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox)])
    }

    func testARemovedPersonSendsNothing() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .removed)
        await push.settled()
        XCTAssertEqual(system.registrations, 0)
        XCTAssertEqual(calls, [])
    }

    /// Turned off in Settings: the server stops sending to this phone, and
    /// the banner shows.
    func testNotificationsTurnedOffUnregistersTheToken() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        let push = registration(system)
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()

        system.status = .denied
        push.refresh()
        await push.settled()
        XCTAssertEqual(calls, [.register(tokenHex, .sandbox), .unregister(tokenHex)])
        XCTAssertTrue(push.showsOffBanner)

        // And back on: registered again, banner gone.
        system.status = .authorized
        push.refresh()
        await push.settled()
        XCTAssertEqual(calls.last, .register(tokenHex, .sandbox))
        XCTAssertFalse(push.showsOffBanner)
    }

    func testTheBannerShowsOnlyWhenDenied() async {
        let system = FakePushSystem(status: .notDetermined)
        let push = registration(system)
        XCTAssertFalse(push.showsOffBanner, "unknown yet")
        push.refresh()
        await push.settled()
        XCTAssertFalse(push.showsOffBanner, "not asked yet")
        system.status = .denied
        push.refresh()
        await push.settled()
        XCTAssertTrue(push.showsOffBanner)
    }

    /// A failed call is retried at the next refresh, not marked done.
    func testAFailedRegistrationIsTriedAgain() async {
        let system = FakePushSystem(status: .authorized, token: tokenBytes)
        var failures = 1
        var sent = 0
        let push = PushRegistration(
            system: system, environment: .sandbox, tokens: InMemoryDeviceTokenStore(),
            register: { _, _ in
                if failures > 0 { failures -= 1; throw APIError.badStatus(502) }
                sent += 1
            },
            unregister: { _ in }
        )
        push.sessionStarted()
        push.update(stage: .active)
        await push.settled()
        XCTAssertEqual(sent, 0)
        push.refresh()
        await push.settled()
        XCTAssertEqual(sent, 1)
    }
}
