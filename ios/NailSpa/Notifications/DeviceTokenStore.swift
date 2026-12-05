import Foundation

/// Where this phone keeps the APNs token it last registered with the server,
/// so sign-out can take it off the account even before APNs has answered in
/// this launch (#161). A push token is an address, not a credential (ADR
/// 0112): knowing one never unregisters someone else's phone, so it does not
/// need the Keychain, which holds only the session token.
protocol DeviceTokenStoring: AnyObject {
    var token: String? { get set }
}

final class InMemoryDeviceTokenStore: DeviceTokenStoring {
    var token: String?
    init(token: String? = nil) { self.token = token }
}

/// The app's store. UserDefaults is a required-reason API, so the privacy
/// manifest must declare `CA92.1` (architecture §10.5).
final class UserDefaultsDeviceTokenStore: DeviceTokenStoring {
    private let defaults: UserDefaults
    private let key = "push.lastDeviceToken"

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var token: String? {
        get { defaults.string(forKey: key) }
        set {
            if let newValue { defaults.set(newValue, forKey: key) } else { defaults.removeObject(forKey: key) }
        }
    }
}
