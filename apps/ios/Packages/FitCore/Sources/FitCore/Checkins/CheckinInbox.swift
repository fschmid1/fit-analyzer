import FitAPI
import Foundation

/// The check-ins of one day.
public struct CheckinDay: Hashable, Sendable, Identifiable {
    /// YYYY-MM-DD in the training timezone.
    public let date: String
    public var checkins: [CoachCheckin]

    public var id: String { date }

    /// Days and check-ins newest first, without dismissed ones.
    public static func group(_ checkins: [CoachCheckin]) -> [CheckinDay] {
        let sorted =
            checkins
            .filter { $0.status != .dismissed }
            // The server always writes them in the same form, so text order is time order.
            .sorted { ($0.createdAt.rawValue, $0.id) > ($1.createdAt.rawValue, $1.id) }
        var days: [CheckinDay] = []
        for checkin in sorted {
            // A changed training timezone can put a day in two places. One
            // section takes both, because sections need unique ids.
            if let index = days.firstIndex(where: { $0.date == checkin.localDate }) {
                days[index].checkins.append(checkin)
            } else {
                days.append(CheckinDay(date: checkin.localDate, checkins: [checkin]))
            }
        }
        return days
    }
}

extension CoachCheckin {
    /// What "Discuss with coach" puts into the composer; the same words as in
    /// the web app.
    public var discussionDraft: String {
        """
        Let's talk about this coach check-in from \(localDate):
        "\(title)"
        "\(excerpt(body, max: 240))"

        What should I focus on next?
        """
    }
}

/// `text` on one line, shortened to `max` UTF-16 units like in JavaScript.
private func excerpt(_ text: String, max: Int) -> String {
    let flat = text.unicodeScalars.split(whereSeparator: isJSSpace).map { String($0) }.joined(separator: " ")
    guard flat.utf16.count > max else { return flat }
    var units = Array(flat.utf16.prefix(max - 1))
    // Not half of an emoji.
    if let last = units.last, UTF16.isLeadSurrogate(last) { units.removeLast() }
    var cut = String(decoding: units, as: UTF16.self)
    while cut.hasSuffix(" ") { cut.removeLast() }
    return cut + "…"
}

/// What `\s` matches in a JavaScript regular expression.
private func isJSSpace(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0x09...0x0D, 0x2028, 0x2029, 0xFEFF: true
    default: scalar.properties.generalCategory == .spaceSeparator
    }
}

extension CoachCheckin {
    /// The body as one line of plain text, for a list.
    public var preview: String { plainText(Markdown.blocks(body)) }
}

private func plainText(_ blocks: [MarkdownBlock]) -> String {
    blocks.map { block in
        switch block {
        case .heading(_, let text), .paragraph(let text): String(text.characters)
        case .code(_, let code): code
        case .quote(let inner): plainText(inner)
        case .list(let items): items.map { plainText($0.blocks) }.joined(separator: " · ")
        case .table, .rule: ""
        }
    }
    .filter { !$0.isEmpty }
    .joined(separator: " ")
    .replacingOccurrences(of: "\n", with: " ")
}
