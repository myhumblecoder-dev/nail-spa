// A stand-in for iOS's notification permission and APNs registration, for
// UI tests and the Simulator. In NailSpa/Dev/, which Release does not
// compile, and inside `#if DEBUG` (ADR 0058).
#if DEBUG
import Foundation

/// `-UITestNotifications <authorized|denied|notDetermined>` replaces iOS's
/// permission with that one, so a UI test can show the "Notifications are
/// off" banner or the ask after admission without a system prompt it can't
/// reliably drive, and every other UI test runs with no prompt over it.
/// `-UITestNotificationsAnswer <authorized|denied>` is what the person "taps"
/// when asked (default denied). `-DevDeviceToken <hex>` is the token APNs
/// "hands back" on registration: a Simulator may get none, and a fixed one
/// lets a test find this phone's pushes in the server's outbox.
///
/// Without `-UITestNotifications` the app uses the real `SystemPush`.
@MainActor
final class DevPushSystem: PushSystem {
    var onToken: ((Data) -> Void)?
    private var status: PushPermission
    private let answer: PushPermission
    private let token: Data?

    init?(arguments: [String]) {
        guard let status = Self.permission(after: "-UITestNotifications", in: arguments) else { return nil }
        self.status = status
        answer = Self.permission(after: "-UITestNotificationsAnswer", in: arguments) ?? .denied
        token = Self.value(after: "-DevDeviceToken", in: arguments).flatMap(Self.bytes(hex:))
    }

    func permission() async -> PushPermission { status }

    func requestPermission() async {
        if status == .notDetermined { status = answer }
    }

    func registerForRemoteNotifications() {
        guard let token else { return }
        // Later, as APNs would answer: never inside the caller's own step.
        Task { @MainActor in self.onToken?(token) }
    }

    private static func permission(after flag: String, in arguments: [String]) -> PushPermission? {
        switch value(after: flag, in: arguments) {
        case "authorized": .authorized
        case "denied": .denied
        case "notDetermined": .notDetermined
        default: nil
        }
    }

    private static func value(after flag: String, in arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: flag), arguments.indices.contains(index + 1) else { return nil }
        return arguments[index + 1]
    }

    static func bytes(hex: String) -> Data? {
        guard hex.count.isMultiple(of: 2), !hex.isEmpty else { return nil }
        var data = Data()
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            guard let byte = UInt8(hex[index..<next], radix: 16) else { return nil }
            data.append(byte)
            index = next
        }
        return data
    }
}
#endif
