import Foundation

public enum APIError: LocalizedError, Equatable, Sendable {
    /// Nobody is signed in, or the sign-in ended for good. The only case that
    /// may send the user back to the login.
    case signedOut
    /// The server answered with an error status and, usually, a reason.
    case server(status: Int, message: String)
    /// A redirect: the Authentik proxy is in front of this route.
    case redirected(location: String?)
    /// The answer does not have the expected shape.
    case decoding(String)
    case invalidConfiguration(String)

    public var errorDescription: String? {
        switch self {
        case .signedOut: "Your sign-in has ended. Sign in again."
        case .server(_, let message): message
        case .redirected: "The server redirected to a login page. The API address must bypass the Authentik proxy."
        case .decoding(let detail): "The server sent an unexpected answer: \(detail)"
        case .invalidConfiguration(let detail): detail
        }
    }

    public var status: Int? {
        if case .server(let status, _) = self { status } else { nil }
    }
}
