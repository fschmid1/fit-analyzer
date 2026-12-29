import CryptoKit
import Foundation

public struct OIDCConfig: Equatable, Sendable {
    public let issuer: String
    public let clientID: String

    public init(issuer: String, clientID: String) throws {
        self.issuer = issuer.trimmingCharacters(in: .whitespacesAndNewlines)
        self.clientID = clientID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard self.issuer.hasPrefix("https://") else {
            throw AuthError.invalidConfiguration("The issuer must start with https://")
        }
        guard !self.clientID.isEmpty else { throw AuthError.invalidConfiguration("The client ID is empty") }
    }
}

/// Trades a refresh token for new tokens. Throws `AuthError.refused` when that
/// can never work again, and anything else when it may work later.
public protocol TokenIssuer: Sendable {
    func refresh(_ tokens: TokenSet) async throws -> TokenSet
}

/// Authorization code flow with PKCE for a public client.
public struct OIDCClient: TokenIssuer {
    public static let redirectURI = "fitanalyzer://oauth/callback"
    public static let callbackScheme = "fitanalyzer"

    public let config: OIDCConfig
    private let urlSession: URLSession

    public init(config: OIDCConfig, urlSession: URLSession = APIClient.makeURLSession()) {
        self.config = config
        self.urlSession = urlSession
    }

    private struct Discovery: Decodable {
        let authorization_endpoint: URL
        let token_endpoint: URL
    }

    private struct TokenResponse: Decodable {
        let access_token: String
        let refresh_token: String?
        let expires_in: Double
    }

    private struct Failure: Decodable {
        let error: String
        let error_description: String?
    }

    /// `authenticate` shows the login page and returns the callback URL.
    @MainActor
    public func signIn(authenticate: (URL) async throws -> URL) async throws -> TokenSet {
        let discovery = try await discover()
        let verifier = Self.randomString()
        let state = Self.randomString()
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))

        guard var components = URLComponents(url: discovery.authorization_endpoint, resolvingAgainstBaseURL: false)
        else { throw AuthError.invalidConfiguration("Invalid authorization endpoint") }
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
        guard let url = components.url else { throw AuthError.invalidConfiguration("Invalid authorization URL") }

        let callback = try await authenticate(url)
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        guard value("state") == state else { throw AuthError.callback("The login callback does not match") }
        if let error = value("error") {
            throw AuthError.callback("Authentik answered \(error): \(value("error_description") ?? "no description")")
        }
        guard let code = value("code") else { throw AuthError.callback("The login callback has no code") }

        return try await requestTokens(
            at: discovery.token_endpoint,
            [
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": Self.redirectURI,
                "code_verifier": verifier,
            ])
    }

    public func refresh(_ tokens: TokenSet) async throws -> TokenSet {
        guard let refreshToken = tokens.refreshToken else { throw AuthError.refused("there is no refresh token") }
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
            throw AuthError.invalidConfiguration("The issuer is not a valid URL")
        }
        return try await fetch(URLRequest(url: url, timeoutInterval: 30), as: Discovery.self, step: "Discovery")
    }

    private func requestTokens(at url: URL, _ parameters: [String: String]) async throws -> TokenSet {
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(
            parameters.merging(["client_id": config.clientID]) { value, _ in value }
                .map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: .unreserved) ?? "")" }
                .joined(separator: "&").utf8)
        let response = try await fetch(request, as: TokenResponse.self, step: "Token request")
        return TokenSet(
            accessToken: response.access_token,
            refreshToken: response.refresh_token,
            expiresAt: .now + response.expires_in)
    }

    private func fetch<Body: Decodable>(
        _ request: URLRequest, as type: Body.Type, step: String
    ) async throws -> Body {
        let (data, response) = try await urlSession.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            let failure = try? JSONDecoder().decode(Failure.self, from: data)
            let detail = failure.map { [$0.error, $0.error_description].compactMap { $0 }.joined(separator: ": ") }
            if failure?.error == "invalid_grant", status < 500 { throw AuthError.refused(detail ?? "invalid_grant") }
            throw AuthError.provider(
                step: step, status: status, detail: detail ?? String(decoding: data.prefix(300), as: UTF8.self))
        }
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            // Not the body: a token response must not end up on screen.
            throw AuthError.provider(step: step, status: status, detail: "unexpected body")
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
