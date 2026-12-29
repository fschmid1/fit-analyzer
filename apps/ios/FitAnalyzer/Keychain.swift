import Foundation
import Security

/// One Codable value per account in the app's own Keychain access group.
enum Keychain {
    private static func query(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app.fitanalyzer.ios",
            kSecAttrAccount as String: account,
        ]
    }

    private static func check(_ status: OSStatus) throws {
        guard status != errSecSuccess else { return }
        let text = SecCopyErrorMessageString(status, nil) as String? ?? "unknown"
        throw ProbeError("Keychain error \(status): \(text)")
    }

    static func save(_ value: some Encodable, account: String) throws {
        let data = try JSONEncoder().encode(value)
        let update = [kSecValueData as String: data] as CFDictionary
        let status = SecItemUpdate(query(account) as CFDictionary, update)
        guard status == errSecItemNotFound else { return try check(status) }

        var item = query(account)
        item[kSecValueData as String] = data
        // Background tasks run while the phone is locked.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        try check(SecItemAdd(item as CFDictionary, nil))
    }

    static func load<Value: Decodable>(_ type: Value.Type, account: String) throws -> Value? {
        var item = query(account)
        item[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(item as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data else { throw ProbeError("Keychain returned no data") }
        return try JSONDecoder().decode(type, from: data)
    }

    static func delete(account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }
}
