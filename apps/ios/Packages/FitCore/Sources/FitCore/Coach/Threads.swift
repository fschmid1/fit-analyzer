import FitAPI
import Foundation

extension Collection where Element == TrainerThread {
    /// "Thread N", above every number in use.
    public var nextThreadName: String {
        let numbers = compactMap { thread in
            thread.name.wholeMatch(of: /Thread (\d+)/).flatMap { Int($0.1) }
        }
        return "Thread \(Swift.max(count, numbers.max() ?? 0) + 1)"
    }
}

extension TrainerThread {
    /// "950", "12.3k" or "1.20M".
    public var contextSize: String {
        let tokens = Double(contextTokens)
        if contextTokens < 1_000 { return "\(contextTokens)" }
        if contextTokens < 1_000_000 { return "\(ToolText.fixed(tokens / 1_000, 1))k" }
        return "\(ToolText.fixed(tokens / 1_000_000, 2))M"
    }
}

/// The file name in a Content-Disposition header, without anything that could
/// lead out of the folder it is written to.
public func exportFilename(contentDisposition header: String?) -> String? {
    guard let header else { return nil }
    let encoded = header.firstMatch(of: /(?i)filename\*=UTF-8''([^;\s]+)/)
        .flatMap { String($0.1).removingPercentEncoding }
    let name = encoded ?? header.firstMatch(of: /(?i)filename="?([^";]+)"?/).map { String($0.1) }
    let safe = name?.replacing(/[\/\\:\x00-\x1f]/, with: "_").trimmingCharacters(in: CharacterSet(charactersIn: ". "))
    return safe.flatMap { $0.isEmpty ? nil : String($0.suffix(120)) }
}
