import Foundation
import Security

/// Where the bearer session token lives.
///
/// Abstracted so tests can use an in-memory store: the Keychain is unreliable
/// in a unit-test bundle built without signing (CODE_SIGNING_ALLOWED=NO).
protocol TokenStoring: AnyObject {
    func read() -> String?
    func write(_ token: String)
    func clear()
}

final class InMemoryTokenStore: TokenStoring {
    private var token: String?
    init(token: String? = nil) { self.token = token }
    func read() -> String? { token }
    func write(_ token: String) { self.token = token }
    func clear() { token = nil }
}

/// Keychain-backed store, the only place the session token is kept
/// (architecture §10.2). Never UserDefaults: the token is a bearer credential,
/// and UserDefaults lands in plain text in device backups.
final class KeychainTokenStore: TokenStoring {
    private let service = "dev.myhumblecoder.nailspa"
    private let account = "session-token"

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func read() -> String? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func write(_ token: String) {
        // Delete-then-add rather than update: no branching on whether an item
        // already exists, and idempotent either way.
        SecItemDelete(baseQuery as CFDictionary)

        var query = baseQuery
        query[kSecValueData as String] = Data(token.utf8)
        // AfterFirstUnlock so a background refresh after a reboot-and-unlock
        // can still authenticate; ThisDeviceOnly keeps the token out of
        // iCloud Keychain and out of backups restored onto another phone.
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(query as CFDictionary, nil)
    }

    func clear() {
        SecItemDelete(baseQuery as CFDictionary)
    }
}
