import CryptoKit
import Foundation

struct OIDCConfig: Equatable {
    let issuer: String
    let clientID: String

    init(issuer: String, clientID: String) throws {
        self.issuer = issuer.trimmingCharacters(in: .whitespacesAndNewlines)
        self.clientID = clientID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard self.issuer.hasPrefix("https://") else { throw ProbeError("Issuer must start with https://") }
        guard !self.clientID.isEmpty else { throw ProbeError("Client ID is empty") }
    }
}

struct TokenSet: Codable {
    var accessToken: String
    var refreshToken: String?
    var expiresAt: Date

    /// Unverified, for display only. The server does the verification.
    func summary() -> String {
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

/// Authorization code flow with PKCE for a public client.
struct OIDCClient {
    static let redirectURI = "fitanalyzer://oauth/callback"
    static let callbackScheme = "fitanalyzer"

    let config: OIDCConfig

    private struct Discovery: Decodable {
        let authorization_endpoint: URL
        let token_endpoint: URL
    }

    private struct TokenResponse: Decodable {
        let access_token: String
        let refresh_token: String?
        let expires_in: Double
    }

    /// `authenticate` shows the login page and returns the callback URL.
    @MainActor
    func signIn(authenticate: (URL) async throws -> URL) async throws -> TokenSet {
        let discovery = try await discover()
        let verifier = Self.randomString()
        let state = Self.randomString()
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))

        guard var components = URLComponents(url: discovery.authorization_endpoint, resolvingAgainstBaseURL: false)
        else { throw ProbeError("Invalid authorization endpoint") }
        components.queryItems =
            (components.queryItems ?? []) + [
                URLQueryItem(name: "response_type", value: "code"),
                URLQueryItem(name: "client_id", value: config.clientID),
                URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
                URLQueryItem(name: "scope", value: "openid profile offline_access"),
                URLQueryItem(name: "state", value: state),
                URLQueryItem(name: "code_challenge", value: challenge),
                URLQueryItem(name: "code_challenge_method", value: "S256"),
            ]
        guard let url = components.url else { throw ProbeError("Invalid authorization URL") }

        let callback = try await authenticate(url)
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        if let error = value("error") {
            throw ProbeError("Authentik answered \(error): \(value("error_description") ?? "no description")")
        }
        guard value("state") == state else { throw ProbeError("Callback state does not match") }
        guard let code = value("code") else { throw ProbeError("Callback has no code") }

        return try await requestTokens(
            at: discovery.token_endpoint,
            [
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": Self.redirectURI,
                "code_verifier": verifier,
            ])
    }

    func refresh(_ tokens: TokenSet) async throws -> TokenSet {
        guard let refreshToken = tokens.refreshToken else {
            throw ProbeError("Access token expired and there is no refresh token. Sign in again.")
        }
        var refreshed = try await requestTokens(
            at: discover().token_endpoint,
            ["grant_type": "refresh_token", "refresh_token": refreshToken])
        // The issuer may keep the old refresh token valid instead of rotating it.
        refreshed.refreshToken = refreshed.refreshToken ?? refreshToken
        return refreshed
    }

    private func discover() async throws -> Discovery {
        let base = config.issuer.hasSuffix("/") ? config.issuer : config.issuer + "/"
        guard let url = URL(string: base + ".well-known/openid-configuration") else {
            throw ProbeError("Issuer is not a valid URL")
        }
        return try await Self.fetch(URLRequest(url: url), as: Discovery.self, step: "Discovery")
    }

    private func requestTokens(at url: URL, _ parameters: [String: String]) async throws -> TokenSet {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var unreserved = CharacterSet.alphanumerics
        unreserved.insert(charactersIn: "-._~")
        request.httpBody = Data(
            parameters.merging(["client_id": config.clientID]) { value, _ in value }
                .map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: unreserved) ?? "")" }
                .joined(separator: "&").utf8)
        let response = try await Self.fetch(request, as: TokenResponse.self, step: "Token request")
        return TokenSet(
            accessToken: response.access_token,
            refreshToken: response.refresh_token,
            expiresAt: .now + response.expires_in)
    }

    private static func fetch<Body: Decodable>(
        _ request: URLRequest, as type: Body.Type, step: String
    ) async throws -> Body {
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            throw ProbeError("\(step) answered \(status): \(String(decoding: data.prefix(300), as: UTF8.self))")
        }
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            // Not the body: a token response must not end up in a shared report.
            throw ProbeError("\(step) answered 200 with an unexpected body: \(describe(error))")
        }
    }

    private static func randomString() -> String {
        base64URL(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
