import FitAPI
import Foundation

/// How sending something failed that would be stored twice if it were sent
/// again: a .fit file or a new note. It is by what may be done about it.
public enum SendOnceError: LocalizedError, Equatable, Sendable {
    /// It certainly did not arrive. Sending it again is safe.
    case notSent(String)
    /// The server read it and does not want it.
    case refused(String)
    /// Nobody knows whether it was stored.
    case unknown

    /// - Parameter hasSentData: Whether some of it is known to have left the phone.
    public init(_ error: any Error, hasSentData: Bool = false) {
        let reason = error.localizedDescription
        self =
            switch error {
            case APIError.server(let status, _):
                switch status {
                case 400, 413, 415, 422: .refused(reason)
                case ..<500: .notSent(reason)
                // Also from a proxy whose server may still have done the work.
                default: .unknown
                }
            // The answer said that it was stored, but not as what.
            case APIError.decoding: .unknown
            // These come before a request, or instead of its answer.
            case is APIError, is AuthError: .notSent(reason)
            case let error as URLError where !hasSentData && Self.beforeSending.contains(error.code): .notSent(reason)
            default: .unknown
            }
    }

    private static let beforeSending: Set<URLError.Code> = [
        .notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .secureConnectionFailed,
        .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateHasUnknownRoot,
        .serverCertificateNotYetValid, .dataNotAllowed, .internationalRoamingOff,
    ]

    public var errorDescription: String? {
        switch self {
        case .notSent(let reason), .refused(let reason): reason
        case .unknown: "The server did not answer, so it may or may not be stored."
        }
    }
}

/// Whether any of the body left the phone.
final class SentData: @unchecked Sendable {
    private let lock = NSLock()
    private var hasSent = false

    var value: Bool { lock.withLock { hasSent } }
    func note() { lock.withLock { hasSent = true } }
}
