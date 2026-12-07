import Foundation
import Observation
import OSLog

/// Whether this phone shows the app's notifications, as far as the app needs
/// to know. Provisional counts as allowed (`SystemPush`).
enum PushPermission: Equatable {
    case notDetermined
    case denied
    case authorized
}

/// The parts of iOS the app's push rules touch: the permission, its prompt
/// and APNs registration. `SystemPush` in the app; a stand-in in tests and,
/// in Debug, in UI tests (`DevPushSystem`), where a system prompt can't be
/// driven reliably and a Simulator may never get a token.
@MainActor
protocol PushSystem: AnyObject {
    /// Set by `PushRegistration`; called with each token APNs hands back.
    var onToken: ((Data) -> Void)? { get set }
    func permission() async -> PushPermission
    /// Shows the system prompt if iOS still will. Returns once answered.
    func requestPermission() async
    func registerForRemoteNotifications()
}

enum DeviceToken {
    /// APNs tokens are bytes; the server takes them as hex (ADR 0112).
    static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}

/// Which APNs host the server must use for this phone's token (ADR 0112).
/// The token belongs to the environment the app was signed for, which is its
/// `aps-environment` entitlement, set from `APS_ENVIRONMENT` per build
/// configuration (project.yml) and copied into Info.plist as
/// `NailSpaAPSEnvironment`, so the app reports exactly what it was signed with.
enum APNsEnvironment: String, Equatable {
    case sandbox
    case production

    init(entitlement: String?) {
        // Anything but "development" is production, the server's own default
        // for a token: a Release build with a broken plist still reaches the
        // phones that matter.
        self = entitlement == "development" ? .sandbox : .production
    }

    static let current = APNsEnvironment(
        entitlement: Bundle.main.object(forInfoDictionaryKey: "NailSpaAPSEnvironment") as? String
    )
}

/// When the app asks for notification permission (ADR 0110 Q8, ux-design
/// §4.1, §4.2). Never at first launch, which is signed out: only once
/// there is something to be told about, after a join request (the approval
/// or decline) or after admission (an invite redeemed, a request approved).
/// The first booking asks too (`askIfNeeded`, once the server has accepted
/// it), but admission always comes first, so it is a fallback.
enum PushPolicy {
    static func shouldAsk(stage: Stage?, permission: PushPermission?) -> Bool {
        guard permission == .notDetermined, let stage else { return false }
        return stage == .requestPending || stage == .active
    }

    /// A removed person's devices are deleted by the server, and it refuses
    /// them; everyone else signed in may hear about their request or visits.
    static func registers(_ stage: Stage?) -> Bool {
        guard let stage else { return false }
        return stage != .removed
    }
}

/// This phone's notifications for whoever is signed in (ADR 0112): asks for
/// permission when `PushPolicy` says, registers the APNs token with the
/// server while allowed, unregisters it once turned off, and says when the
/// "Notifications are off" banner shows (ux-design §5).
///
/// `AppState` tells it the session and stage; the app tells it about
/// foregrounds and tokens. The work runs one step at a time, in order, so a
/// stage change can't race an earlier permission prompt.
@MainActor
@Observable
final class PushRegistration {
    /// Nil until first read.
    private(set) var permission: PushPermission?
    /// The token to send with sign-out so the phone leaves the account (ADR
    /// 0112): this launch's once APNs has answered, else the one the server
    /// was last given, kept from an earlier launch (#161). Without the kept
    /// one, a sign-out before APNs answers would leave the token on the
    /// account it is leaving.
    var deviceToken: String? { launchToken ?? tokens.token }

    var showsOffBanner: Bool { permission == .denied }

    /// This phone's token, as hex, once APNs has given one this launch. Only
    /// this one is registered: a kept token may be out of date (iOS reissues
    /// them), and APNs answers every launch anyway.
    @ObservationIgnored private var launchToken: String?
    @ObservationIgnored private var stage: Stage?
    /// What the server was last told this session, so a /me reload or a
    /// foreground repeats nothing. Reset by a new session: the token moves to
    /// whoever signs in next ("phone wins").
    @ObservationIgnored private var told: Told?
    /// Bumped by every sign-in and sign-out. A call still out when the
    /// account changes answers for the old session: it must not mark the
    /// token as told for the new one (#161), or the new account's
    /// registration is skipped until the next launch.
    @ObservationIgnored private var session = 0
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private let system: PushSystem
    @ObservationIgnored private let environment: APNsEnvironment
    @ObservationIgnored private let tokens: DeviceTokenStoring
    @ObservationIgnored private let register: @MainActor (String, APNsEnvironment) async throws -> Void
    @ObservationIgnored private let unregister: @MainActor (String) async throws -> Void
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "push")

    private struct Told: Equatable {
        let token: String
        let allowed: Bool
    }

    init(
        system: PushSystem,
        environment: APNsEnvironment,
        tokens: DeviceTokenStoring,
        register: @escaping @MainActor (String, APNsEnvironment) async throws -> Void,
        unregister: @escaping @MainActor (String) async throws -> Void
    ) {
        self.system = system
        self.environment = environment
        self.tokens = tokens
        self.register = register
        self.unregister = unregister
        system.onToken = { [weak self] token in self?.received(token: token) }
    }

    // MARK: - What the app tells it

    /// A new session: whatever was told to the server was for someone else.
    func sessionStarted() {
        session += 1
        told = nil
    }

    func sessionEnded() {
        session += 1
        stage = nil
        told = nil
    }

    /// The server accepted a sign-out that carried `sent`: that token is on
    /// no account now, so the phone stops keeping it. Only that one: a token
    /// iOS reissued and the server accepted while the sign-out was out is
    /// still registered. An unconfirmed sign-out keeps it, for the next one
    /// to send.
    func signOutConfirmed(sent: String?) {
        guard let sent, tokens.token == sent else { return }
        tokens.token = nil
    }

    /// The server confirmed an account deletion, which deleted every device
    /// row the account had (src/lib/deletion.ts). The token the phone kept
    /// is the one it last registered, normally for that account, so it is on
    /// no account now: keeping it would only send a stale token with the next
    /// sign-out, the same reason a confirmed sign-out forgets the one it sent.
    /// (If an earlier account's unconfirmed sign-out left its token here and
    /// this account never registered one, that earlier row stays until the
    /// phone registers again, which moves the token: "phone wins".)
    func accountDeleted() {
        tokens.token = nil
    }

    /// Where the signed-in person is now (nil: signed out).
    func update(stage: Stage?) {
        self.stage = stage
        refresh()
    }

    /// At launch and back in front: the person may have changed the
    /// permission in Settings meanwhile.
    func refresh() {
        enqueue { await $0.check(asking: true) }
    }

    /// A first booking the server accepted (ADR 0110 Q8): ask if it never
    /// happened. Not when the Book sheet opens, and not after a change.
    func askIfNeeded() {
        enqueue { await $0.check(asking: true) }
    }

    func received(token: Data) {
        let hex = DeviceToken.hex(token)
        enqueue { me in
            me.launchToken = hex
            await me.tellServer()
        }
    }

    /// Waits for everything asked of it so far (tests, and nothing else).
    func settled() async {
        // A step can queue another (a token arriving mid-check): wait for
        // the queue to stop growing.
        while let current = work {
            await current.value
            if work == current { return }
        }
    }

    // MARK: - The work

    private func enqueue(_ step: @escaping @MainActor (PushRegistration) async -> Void) {
        let previous = work
        work = Task { [weak self] in
            await previous?.value
            guard let self else { return }
            await step(self)
        }
    }

    private func check(asking: Bool) async {
        permission = await system.permission()
        guard PushPolicy.registers(stage) else { return }
        if asking, PushPolicy.shouldAsk(stage: stage, permission: permission) {
            await system.requestPermission()
            permission = await system.permission()
        }
        // iOS hands out a token whatever the permission, and may change it, so
        // ask every time; it answers through `received(token:)`.
        system.registerForRemoteNotifications()
        await tellServer()
    }

    private func tellServer() async {
        guard let token = launchToken, PushPolicy.registers(stage) else { return }
        let allowed: Bool
        switch permission {
        case .authorized: allowed = true
        case .denied: allowed = false
        // Not asked yet: nothing would show, and nothing needs undoing.
        case .notDetermined, nil: return
        }
        let next = Told(token: token, allowed: allowed)
        guard told != next else { return }
        let asked = session
        do {
            if allowed {
                try await register(token, environment)
            } else {
                try await unregister(token)
            }
            // The account changed while the call was out: it told the server
            // about the old session, and the new one must still be told.
            guard session == asked else { return }
            told = next
            // Kept for a sign-out in a later launch, before APNs answers: what
            // the server holds for this phone and this account.
            if allowed {
                tokens.token = token
            } else if tokens.token == token {
                tokens.token = nil
            }
        } catch {
            // Left untold, so the next launch or foreground tries again.
            Self.log.notice("Device \(allowed ? "registration" : "removal", privacy: .public) failed: \(String(describing: error), privacy: .public)")
        }
    }
}
