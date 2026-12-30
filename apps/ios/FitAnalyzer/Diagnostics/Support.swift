import Foundation

struct ProbeError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

/// The full error, because the user reads it off the phone.
func describe(_ error: Error) -> String {
    if let error = error as? ProbeError { return error.localizedDescription }
    let ns = error as NSError
    return "\(ns.localizedDescription)\n[\(ns.domain) \(ns.code)] \(error)"
}

extension Error {
    /// Whether a file certainly is not there, and not just unreadable, as every
    /// file is before the first unlock.
    var isNoSuchFile: Bool {
        let code = (self as? CocoaError)?.code
        return code == .fileReadNoSuchFile || code == .fileNoSuchFile
    }
}

enum LogKey {
    static let isForeground = "isForeground"
    static let healthLastWake = "healthLastWake"
    static let healthLastSync = "healthLastSync"
    static let healthLastError = "healthLastError"
    static let refreshRegistered = "refreshRegistered"
    static let refreshLastRun = "refreshLastRun"
    static let refreshProblem = "refreshProblem"
}

/// Last-occurrence log for things that happen while no UI is showing.
enum EventLog {
    static func record(_ text: String, key: String, defaults: UserDefaults = .standard) {
        defaults.set(
            "\(Date.now.formatted(date: .abbreviated, time: .standard)): \(text)", forKey: key)
    }
}
