import Foundation
import Security

/// Small values the app leaves for its widgets.
///
/// They go through a shared Keychain group and not an App Group, because Apple
/// gives a free account profiles without the App Group but with every Keychain
/// group of the team. That suits a few kilobytes, no more.
enum SharedStore {
    struct Failure: LocalizedError {
        let status: OSStatus
        var errorDescription: String? {
            "Shared Keychain: \(SecCopyErrorMessageString(status, nil) as String? ?? "unknown") (\(status))"
        }
    }

    /// The team in front depends on who signed the build.
    static let group = SigningInfo().appIDPrefix + "app.fitanalyzer.shared"

    /// Nil when there is nothing. Throws before the first unlock after a restart.
    static func read(_ key: String) throws -> Data? {
        var item = query(key)
        item[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(item as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        return result as? Data
    }

    /// Nil removes the value.
    static func write(_ value: Data?, for key: String) throws {
        guard let value else {
            let status = SecItemDelete(query(key) as CFDictionary)
            if status != errSecItemNotFound { try check(status) }
            return
        }
        let status = SecItemUpdate(query(key) as CFDictionary, [kSecValueData as String: value] as CFDictionary)
        guard status == errSecItemNotFound else { return try check(status) }
        var item = query(key)
        item[kSecValueData as String] = value
        // Widgets on the Lock Screen read it while the phone is locked.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        try check(SecItemAdd(item as CFDictionary, nil))
    }

    private static func query(_ key: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app.fitanalyzer.shared",
            kSecAttrAccount as String: key,
            kSecAttrAccessGroup as String: group,
        ]
    }

    private static func check(_ status: OSStatus) throws {
        if status != errSecSuccess { throw Failure(status: status) }
    }
}
