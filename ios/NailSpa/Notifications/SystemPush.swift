import UIKit
import UserNotifications

/// iOS's notification permission and APNs registration, behind the
/// `PushSystem` seam so the rules in `PushRegistration` run in tests (and UI
/// tests, through the Debug stand-in) without a system prompt.
///
/// One instance, because the token comes back through the app delegate
/// (`AppDelegate.application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`),
/// which has no other way to find whoever asked for it.
@MainActor
final class SystemPush: PushSystem {
    static let shared = SystemPush()

    var onToken: ((Data) -> Void)?

    private init() {}

    func permission() async -> PushPermission {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        return PushPermission(settings.authorizationStatus)
    }

    /// Shows the system prompt once; iOS answers at once after that.
    func requestPermission() async {
        // A refusal is an answer, not an error; `permission()` reads it next.
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
    }

    /// The token arrives later through the app delegate, or never (a
    /// Simulator without APNs, no network): nothing waits on it.
    func registerForRemoteNotifications() {
        UIApplication.shared.registerForRemoteNotifications()
    }

    func deliver(_ token: Data) {
        onToken?(token)
    }
}

extension PushPermission {
    init(_ status: UNAuthorizationStatus) {
        switch status {
        case .notDetermined: self = .notDetermined
        case .denied: self = .denied
        // Provisional and ephemeral deliver too (quietly, or for an App Clip).
        case .authorized, .provisional, .ephemeral: self = .authorized
        @unknown default: self = .authorized
        }
    }
}
