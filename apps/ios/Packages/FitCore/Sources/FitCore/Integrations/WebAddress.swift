import Foundation

/// The address of the web app. Connecting Strava, Wahoo and Google happens
/// there, because the browser signs in through Authentik and cannot send the
/// app's token.
public struct WebAddress: Equatable, Sendable {
    public enum Provider: String, Sendable {
        case strava, wahoo, google
    }

    public struct Problem: LocalizedError, Equatable {
        public let errorDescription: String?
    }

    /// Scheme, host and port only.
    public let origin: URL

    /// Takes any address copied from the browser. `apiURL` is the app's own
    /// server address, which is the one mistake that is easy to make here.
    public init(_ text: String, apiURL: String = "") throws(Problem) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            throw Problem(errorDescription: "Enter the address you use for the web app in a browser.")
        }
        guard let parts = URLComponents(string: text), let host = parts.host, !host.isEmpty,
            parts.scheme?.lowercased() == "https", parts.user == nil
        else { throw Problem(errorDescription: "The web address must start with https://") }
        var origin = URLComponents()
        origin.scheme = "https"
        origin.host = host.lowercased()
        origin.port = parts.port
        guard let url = origin.url else { throw Problem(errorDescription: "The web address is not valid.") }
        if let api = URLComponents(string: apiURL.trimmingCharacters(in: .whitespacesAndNewlines)),
            api.host?.lowercased() == origin.host, api.port ?? 443 == parts.port ?? 443
        {
            throw Problem(
                errorDescription: "This is the API address, which a browser cannot sign in to. "
                    + "Enter the address of the web app.")
        }
        self.origin = url
    }

    /// The page that starts the provider's login.
    public func connect(
        _ provider: Provider, reauthorize: Bool = false, timezone: String = TimeZone.current.identifier
    ) -> URL {
        let page = api(provider.rawValue, "connect")
        switch provider {
        case .strava where reauthorize: return page.appending(queryItems: [URLQueryItem(name: "reauthorize", value: "1")])
        case .google: return page.appending(queryItems: [URLQueryItem(name: "tz", value: timezone)])
        default: return page
        }
    }

    /// Where the Health Auto Export app sends its data.
    public var healthAutoExport: URL { api("health-auto-export") }

    private func api(_ path: String...) -> URL {
        path.reduce(origin.appending(path: "api")) { $0.appending(path: $1) }
    }
}
