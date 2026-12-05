import OSLog
import UIKit
import UserNotifications

/// Hands every notification tap to the `Router` (ADR 0051). Roughly has no
/// delegate at all, so its taps only open the app; here every push carries
/// a `route` (`src/lib/providers/apnsPayload.ts`) and a tap lands on it.
///
/// Set as the notification center's delegate in
/// `application(_:didFinishLaunchingWithOptions:)`: a tap that cold-launches
/// the app is delivered only to a delegate that is set by then.
final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    private let router: Router

    init(router: Router) {
        self.router = router
    }

    /// `route` sits beside `aps` in the payload.
    static func route(from userInfo: [AnyHashable: Any]) -> String? {
        userInfo["route"] as? String
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        // A push without a route is a server bug; it still opens the
        // landing tab rather than wherever the app happened to be.
        let route = Self.route(from: response.notification.request.content.userInfo) ?? ""
        let router = router
        Task { @MainActor in
            router.open(path: route)
            completionHandler()
        }
    }

    /// Without this, iOS drops a push that arrives while the app is open.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        // A message push refreshes its thread now, not only when tapped
        // (ADR 0012: iOS refreshes on open and on push).
        let route = Self.route(from: notification.request.content.userInfo) ?? ""
        let router = router
        Task { @MainActor in router.received(path: route) }
        completionHandler([.banner, .list, .sound])
    }
}

/// Owns the Router and the notification delegate, because only the app
/// delegate runs early enough to catch a cold-launch tap.
final class AppDelegate: NSObject, UIApplicationDelegate {
    let router: Router = {
        var schemes: Set<String> = []
        #if DEBUG
        // The scheme Debug alone registers (debug-plist.sh, ADR 0058).
        schemes.insert(DevLinks.scheme)
        #endif
        return Router(webHosts: Set([AppConfig.apiBaseURL.host].compactMap { $0 }), schemes: schemes)
    }()

    private lazy var notifications = NotificationDelegate(router: router)

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = notifications
        return true
    }

    /// APNs answered `registerForRemoteNotifications` (SystemPush): the token
    /// goes to `PushRegistration`, which tells the server (ADR 0112).
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { SystemPush.shared.deliver(deviceToken) }
    }

    /// No token this time (no network, a Simulator without APNs). Nothing to
    /// undo: the next launch or foreground asks again.
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Self.log.notice("APNs registration failed: \(error.localizedDescription, privacy: .public)")
    }

    private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "push")
}
