import Foundation

/// What can go wrong between the app and the identity provider.
public enum AuthError: LocalizedError, Equatable, Sendable {
    /// The provider will never accept these tokens again; only a new sign-in
    /// helps. Every other case keeps the session.
    case refused(String)
    case provider(step: String, status: Int, detail: String)
    case callback(String)
    case keychain(status: OSStatus, detail: String)
    case invalidConfiguration(String)

    public var errorDescription: String? {
        switch self {
        case .refused(let detail): "The sign-in has ended: \(detail)"
        case .provider(let step, let status, let detail): "\(step) answered \(status): \(detail)"
        case .callback(let detail): detail
        case .keychain(let status, let detail): "Keychain error \(status): \(detail)"
        case .invalidConfiguration(let detail): detail
        }
    }
}
