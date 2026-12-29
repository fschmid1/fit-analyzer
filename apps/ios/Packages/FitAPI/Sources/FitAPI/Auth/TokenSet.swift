import Foundation

public struct TokenSet: Codable, Equatable, Sendable {
    public var accessToken: String
    public var refreshToken: String?
    public var expiresAt: Date

    public init(accessToken: String, refreshToken: String?, expiresAt: Date) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.expiresAt = expiresAt
    }

    /// Unverified, for display only. The server does the verification.
    public func summary() -> String {
        let parts = accessToken.split(separator: ".").map(String.init)
        guard
            parts.count == 3,
            let header = Self.decode(parts[0]),
            let claims = Self.decode(parts[1])
        else { return "Access token is not a JWT" }
        func text(_ value: Any?) -> String { value.map { "\($0)" } ?? "MISSING" }
        return """
            alg: \(text(header["alg"]))
            iss: \(text(claims["iss"]))
            aud: \(text(claims["aud"]))
            preferred_username: \(text(claims["preferred_username"]))
            refresh token: \(refreshToken == nil ? "MISSING" : "yes")
            expires: \(expiresAt.formatted(date: .abbreviated, time: .standard))
            """
    }

    private static func decode(_ part: String) -> [String: Any]? {
        var base64 = part.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let data = Data(base64Encoded: base64) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
}
