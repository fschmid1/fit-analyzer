import Foundation

/// Calls the FIT Analyzer server with the stored access token.
@MainActor
struct APIClient {
    static let tokenAccount = "tokens"

    let baseURL: String
    let oidc: OIDCClient

    /// Refreshes shortly before expiry, and once more when the server says 401.
    func getMe() async throws -> String {
        guard var tokens = try Keychain.load(TokenSet.self, account: Self.tokenAccount) else {
            throw ProbeError("Not signed in. Run the login probe first.")
        }
        var refreshed = false
        if tokens.expiresAt < .now + 60 {
            tokens = try await refresh(tokens)
            refreshed = true
        }
        var (status, detail, username) = try await requestMe(tokens)
        if status == 401, !refreshed {
            tokens = try await refresh(tokens)
            refreshed = true
            (status, detail, username) = try await requestMe(tokens)
        }
        guard status == 200, let username else { throw ProbeError(detail) }
        return "Signed in to the server as \(username)\(refreshed ? " (after a token refresh)" : "")\n\(detail)"
    }

    /// Forces the refresh path, which otherwise only runs near expiry.
    func refreshNow() async throws -> TokenSet {
        guard let tokens = try Keychain.load(TokenSet.self, account: Self.tokenAccount) else {
            throw ProbeError("Not signed in. Run the login probe first.")
        }
        return try await refresh(tokens)
    }

    private func refresh(_ tokens: TokenSet) async throws -> TokenSet {
        let refreshed = try await oidc.refresh(tokens)
        try Keychain.save(refreshed, account: Self.tokenAccount)
        return refreshed
    }

    private func requestMe(_ tokens: TokenSet) async throws -> (Int, String, String?) {
        struct Me: Decodable { let username: String }

        let base = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/").union(.whitespacesAndNewlines))
        guard base.hasPrefix("https://"), let url = URL(string: base + "/api/me") else {
            throw ProbeError("API URL must start with https://")
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("Bearer \(tokens.accessToken)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request, delegate: NoRedirects())
        guard let http = response as? HTTPURLResponse else { throw ProbeError("No HTTP response") }

        var detail = "GET \(url.absoluteString) → \(http.statusCode)"
        if let location = http.value(forHTTPHeaderField: "Location") {
            detail += "\nRedirects to \(location.prefix(200)): the Authentik proxy is still in front of this route."
        }
        detail += "\n\(String(decoding: data.prefix(300), as: UTF8.self))"
        return (http.statusCode, detail, try? JSONDecoder().decode(Me.self, from: data).username)
    }
}

/// A redirect means the proxy wants a cookie login, which must show as a failure.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }
}
