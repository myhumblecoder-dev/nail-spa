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
/// The first booking asks too (`askIfNeeded`), but admission always comes
/// first, so it is a fallback.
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
    /// This phone's token, as hex, once APNs has given one this launch. Sent
    /// with sign-out so the phone leaves the account (ADR 0112).
    @ObservationIgnored private(set) var deviceToken: String?

    var showsOffBanner: Bool { permission == .denied }

    @ObservationIgnored private var stage: Stage?
    /// What the server was last told this session, so a /me reload or a
    /// foreground repeats nothing. Reset by a new session: the token moves to
    /// whoever signs in next ("phone wins").
    @ObservationIgnored private var told: Told?
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private let system: PushSystem
    @ObservationIgnored private let environment: APNsEnvironment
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
        register: @escaping @MainActor (String, APNsEnvironment) async throws -> Void,
        unregister: @escaping @MainActor (String) async throws -> Void
    ) {
        self.system = system
        self.environment = environment
        self.register = register
        self.unregister = unregister
        system.onToken = { [weak self] token in self?.received(token: token) }
    }

    // MARK: - What the app tells it

    /// A new session: whatever was told to the server was for someone else.
    func sessionStarted() {
        told = nil
    }

    func sessionEnded() {
        stage = nil
        told = nil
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

    /// The first booking (ADR 0110 Q8): ask if it never happened.
    func askIfNeeded() {
        enqueue { await $0.check(asking: true) }
    }

    func received(token: Data) {
        let hex = DeviceToken.hex(token)
        enqueue { me in
            me.deviceToken = hex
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
        guard let token = deviceToken, PushPolicy.registers(stage) else { return }
        let allowed: Bool
        switch permission {
        case .authorized: allowed = true
        case .denied: allowed = false
        // Not asked yet: nothing would show, and nothing needs undoing.
        case .notDetermined, nil: return
        }
        let next = Told(token: token, allowed: allowed)
        guard told != next else { return }
        do {
            if allowed {
                try await register(token, environment)
            } else {
                try await unregister(token)
            }
            told = next
        } catch {
            // Left untold, so the next launch or foreground tries again.
            Self.log.notice("Device \(allowed ? "registration" : "removal", privacy: .public) failed: \(String(describing: error), privacy: .public)")
        }
    }
}
