import FitAPI
import Foundation

/// Numbers and times as the web app's tool cards write them.
enum ToolText {
    /// Like a number in a JavaScript template string.
    static func number(_ value: Double) -> String {
        value == value.rounded() && abs(value) < 1e15 ? String(Int(value)) : "\(value)"
    }

    /// Like `toFixed`, which rounds halves away from zero.
    static func fixed(_ value: Double, _ places: Int) -> String {
        let factor = pow(10, Double(places))
        let scaled = abs(value) * factor
        let isExactHalf =
            scaled.truncatingRemainder(dividingBy: 1) == 0.5 && scaled.addingProduct(-abs(value), factor) == 0
        let rounded = isExactHalf ? (scaled + 0.5).rounded(.down) / factor * (value < 0 ? -1 : 1) : value
        return String(format: "%.\(places)f", rounded)
    }

    static func signed(_ value: Double) -> String { (value > 0 ? "+" : "") + fixed(value, 1) }

    /// "1:02:03" or "2:03".
    static func elapsed(_ seconds: Double) -> String {
        let total = Int(max(0, seconds).jsRounded)
        let tail = (total % 60).padded
        return total >= 3600 ? "\(total / 3600):\((total % 3600 / 60).padded):\(tail)" : "\(total / 60):\(tail)"
    }

    /// "62:05", also beyond an hour.
    static func minutesAndSeconds(_ seconds: Double) -> String {
        let total = Int(max(0, seconds).jsRounded)
        return "\(total / 60):\((total % 60).padded)"
    }

    /// "2h 5m" or "45m".
    static func hoursAndMinutes(_ seconds: Double) -> String {
        let total = Int(max(0, seconds))
        return total >= 3600 ? "\(total / 3600)h \(total % 3600 / 60)m" : "\(total / 60)m"
    }

    /// "4m 30s", "5m" or "30s". `whole` keeps the zero that `5m 0s` ends in.
    static func duration(_ seconds: Double, whole: Bool = false) -> String {
        let total = Int(max(0, seconds).jsRounded)
        let (minutes, rest) = (total / 60, total % 60)
        if minutes == 0 { return "\(rest)s" }
        return rest == 0 && !whole ? "\(minutes)m" : "\(minutes)m \(rest)s"
    }

    static func compass(_ degrees: Double) -> String {
        let names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        return names[((Int((degrees / 45).jsRounded) % 8) + 8) % 8]
    }

    /// "Wed 30 Dec" for a calendar day.
    static func day(_ day: String) -> String {
        guard let date = date(day) else { return day }
        return date.formatted(
            Date.VerbatimFormatStyle(
                format: "\(weekday: .abbreviated) \(day: .defaultDigits) \(month: .abbreviated)",
                locale: Locale(identifier: "en_GB"), timeZone: .gmt, calendar: Calendar(identifier: .gregorian)))
    }

    static func date(_ day: String) -> Date? {
        try? Date(String(day.prefix(10)), strategy: Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day())
    }
}

extension Int {
    fileprivate var padded: String { self < 10 ? "0\(self)" : "\(self)" }
}

/// Reading a payload field by field: a field that is missing or of another
/// type is nil, and whoever needs it decides whether the card still makes sense.
extension JSONValue {
    var arrayValue: [JSONValue]? { if case .array(let value) = self { value } else { nil } }

    func number(_ key: String) -> Double? {
        guard let value = self[key]?.doubleValue, value.isFinite, abs(value) < 1e12 else { return nil }
        return value
    }
    func string(_ key: String) -> String? { self[key]?.stringValue }
    func text(_ key: String) -> String? { string(key).flatMap { $0.isEmpty ? nil : $0 } }
    func array(_ key: String) -> [JSONValue]? { self[key]?.arrayValue }
    func strings(_ key: String) -> [String] { array(key)?.compactMap(\.stringValue) ?? [] }
    /// The readable elements of a list; nil when there is no list.
    func list<Element>(_ key: String, _ read: (JSONValue) -> Element?) -> [Element]? {
        array(key)?.compactMap(read)
    }
}
