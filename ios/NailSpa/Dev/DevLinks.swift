// The Simulator's stand-in for universal links (architecture §14.6), and the
// notification permission the push UI test needs. In NailSpa/Dev/, which
// Release does not compile, and inside `#if DEBUG` (ADR 0058).
#if DEBUG
import UserNotifications

enum DevLinks {
    /// `nailspa://<route>` works like `https://<domain>/<route>`. Registered
    /// only in the Debug Info.plist (scripts/debug-plist.sh), and only Debug
    /// hands it to the Router, so a store build knows nothing of it.
    static let scheme = "nailspa"
}

enum DevNotifications {
    /// `-UITestAllowNotifications`: ask for notification permission at
    /// launch, so `scripts/sim-push.sh` shows a banner to tap. The real
    /// permission prompt is a later story (S11); a UI test taps Allow on
    /// this one.
    static func requested(in arguments: [String]) -> Bool {
        arguments.contains("-UITestAllowNotifications")
    }

    static func requestPermission() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
    }
}
#endif
