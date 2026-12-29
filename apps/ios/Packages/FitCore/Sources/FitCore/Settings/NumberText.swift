import Foundation

/// Numbers as the athlete types them and as the web app prints them.
public enum NumberText {
    /// Nil for anything but a plain positive or zero number. Takes both decimal
    /// separators, because the keyboard offers the one of the phone's region.
    public static func parse(_ text: String) -> Double? {
        let text = text.trimmingCharacters(in: .whitespaces)
        guard text.wholeMatch(of: /\d+([.,]\d+)?/) != nil else { return nil }
        return Double(text.replacingOccurrences(of: ",", with: "."))
    }

    /// For a text field: no grouping, and decimals only where there are some.
    public static func field(_ value: Double?, locale: Locale = .current) -> String {
        guard let value else { return "" }
        return value.formatted(.number.grouping(.never).precision(.fractionLength(0...2)).locale(locale))
    }

    /// A figure as the server rounded it.
    public static func figure(_ value: Double, locale: Locale = .current) -> String {
        value.formatted(.number.precision(.fractionLength(0...2)).locale(locale))
    }
}
