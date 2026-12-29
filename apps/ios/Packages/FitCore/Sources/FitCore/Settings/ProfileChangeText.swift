import FitAPI

/// How the change history names and prints the fields of the profile.
public enum ProfileChangeText {
    private static let labels = [
        "ftp": "FTP", "maxHr": "Max HR", "goalEventDate": "Goal date", "goalEventName": "Goal event",
        "goalDescription": "Goal", "weeklyHours": "Hours/week", "focusAreas": "Focus areas", "location": "Location",
        "powerZones": "Power zones", "hrZones": "HR zones",
    ]

    public static func field(_ name: String) -> String { labels[name] ?? name }

    public static func source(_ source: ProfileChangeSource) -> String {
        switch source {
        case .manual: "You"
        case .updateProfile: "Trainer"
        case .setZones: "Trainer (zones)"
        case .resetZones: "Trainer (reset)"
        default: source.rawValue
        }
    }

    public static func value(_ value: JSONValue?) -> String {
        switch value {
        case nil, .null: "—"
        case .number(let number): NumberText.figure(number)
        case .string(let text): text.isEmpty ? "—" : text
        case .bool(let flag): flag ? "Yes" : "No"
        // Short lists of words, such as the focus areas, say more than a count.
        case .array(let items):
            items.isEmpty
                ? "—"
                : items.allSatisfy(\.isText) ? items.map { Self.value($0) }.joined(separator: ", ")
                    : "\(items.count) \(items.count == 1 ? "item" : "items")"
        case .object: "Changed"
        }
    }
}

extension JSONValue {
    fileprivate var isText: Bool { if case .string = self { true } else { false } }
}
