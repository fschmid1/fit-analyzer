import Foundation
import Security

/// Where the tokens survive a relaunch.
public protocol TokenStorage: Sendable {
    /// Nil only when nothing is stored; throws when the storage cannot be read.
    func load() throws -> TokenSet?
    func save(_ tokens: TokenSet) throws
    func delete() throws
}

/// One item in the app's own Keychain access group.
public struct KeychainTokenStorage: TokenStorage {
    private let service: String
    private let account: String

    public init(service: String = "app.fitanalyzer.ios", account: String = "tokens") {
        self.service = service
        self.account = account
    }

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    private func check(_ status: OSStatus) throws {
        guard status != errSecSuccess else { return }
        throw AuthError.keychain(
            status: status, detail: SecCopyErrorMessageString(status, nil) as String? ?? "unknown")
    }

    public func load() throws -> TokenSet? {
        var item = query
        item[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(item as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data else { throw AuthError.keychain(status: errSecDecode, detail: "no data") }
        // An unreadable item can never be used again, so it counts as absent.
        return try? JSONDecoder().decode(TokenSet.self, from: data)
    }

    public func save(_ tokens: TokenSet) throws {
        let data = try JSONEncoder().encode(tokens)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        guard status == errSecItemNotFound else { return try check(status) }

        var item = query
        item[kSecValueData as String] = data
        // Background tasks run while the phone is locked.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        try check(SecItemAdd(item as CFDictionary, nil))
    }

    public func delete() throws {
        let status = SecItemDelete(query as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }
}

/// For previews and tests.
public final class InMemoryTokenStorage: TokenStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: TokenSet?

    public init(_ tokens: TokenSet? = nil) { self.tokens = tokens }

    public func load() -> TokenSet? { lock.withLock { tokens } }
    public func save(_ tokens: TokenSet) { lock.withLock { self.tokens = tokens } }
    public func delete() { lock.withLock { tokens = nil } }
}
