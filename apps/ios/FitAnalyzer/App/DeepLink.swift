import Foundation

/// A place in the app that something outside it can point to.
///
/// `fitanalyzer://` URLs and the server's in-app routes share one grammar, so
/// `fitanalyzer://activity/42` and `/activity/42` are the same place. A link is
/// untrusted input: whatever does not match exactly is no link at all.
enum DeepLink: Hashable {
    case activities
    case activity(String)
    /// The day is YYYY-MM-DD.
    case plan(date: String?)
    case coach
    case thread(String)
    case inbox
    case checkin(String)
    case more

    static let scheme = "fitanalyzer"

    /// Nil also for `fitanalyzer://oauth/callback`, which belongs to the login
    /// session and must never be handled as navigation.
    init?(url: URL) {
        guard url.scheme?.lowercased() == Self.scheme, let host = url.host() else { return nil }
        self.init(segments: [host] + Self.segments(url.path()), query: Self.query(url.absoluteString))
    }

    /// An in-app route the server wrote for the web app, such as a check-in's
    /// `/plan?date=2026-12-29`.
    init?(route: String) {
        guard route.hasPrefix("/"), !route.hasPrefix("//"), let components = URLComponents(string: route) else {
            return nil
        }
        self.init(segments: Self.segments(components.path), query: Self.query(route))
    }

    private init?(segments: [String], query: [String: String]) {
        guard let place = segments.first, segments.count <= 2 else { return nil }
        let id = segments.count == 2 ? segments[1] : nil
        if let id, !Self.isID(id) { return nil }
        switch (place, id) {
        case ("activities", nil): self = .activities
        case ("activity", let id?): self = .activity(id)
        case ("plan", nil):
            let date = query["date"]
            if let date, !Self.isDay(date) { return nil }
            self = .plan(date: date)
        case ("coach", nil): self = .coach
        case ("coach", let id?): self = .thread(id)
        case ("inbox", nil): self = .inbox
        case ("checkin", let id?): self = .checkin(id)
        case ("more", nil): self = .more
        default: return nil
        }
    }

    private static func segments(_ path: String) -> [String] {
        path.split(separator: "/").map(String.init)
    }

    private static func query(_ link: String) -> [String: String] {
        let items = URLComponents(string: link)?.queryItems ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first })
    }

    private static func isID(_ text: String) -> Bool {
        text.wholeMatch(of: /[A-Za-z0-9_\-]{1,128}/) != nil
    }

    private static func isDay(_ text: String) -> Bool {
        guard text.wholeMatch(of: /\d{4}-\d{2}-\d{2}/) != nil else { return false }
        let parts = text.split(separator: "-").compactMap { Int($0) }
        return DateComponents(
            calendar: Calendar(identifier: .gregorian), year: parts[0], month: parts[1], day: parts[2]
        ).isValidDate
    }
}
