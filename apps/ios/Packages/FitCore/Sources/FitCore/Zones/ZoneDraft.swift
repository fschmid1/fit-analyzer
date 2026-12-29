import FitAPI
import Foundation

/// One side of the zones while it is edited. A zone ends where the next one
/// begins, so there is one number per zone and no gap or overlap to get wrong.
public struct ZoneDraft: Equatable, Sendable {
    public let names: [String]
    /// The first watt or beat of each zone.
    public var lowers: [String]
    /// The end of the top zone; empty when it has none.
    public var top: String

    public init(_ zones: [ZoneRange]) {
        names = zones.map(\.name)
        lowers = zones.map { NumberText.field($0.lower) }
        top = NumberText.field(zones.last?.upper)
    }

    /// Where a zone ends, as text for its row.
    public func end(of index: Int) -> String {
        let end = index + 1 < lowers.count ? lowers[index + 1] : top
        return end.trimmingCharacters(in: .whitespaces)
    }

    /// The first number that cannot be saved. The index after the last zone is
    /// the end of the top zone.
    public struct Problem: Equatable, Sendable {
        public let index: Int
        public let text: String

        public init(index: Int, text: String) {
            self.index = index
            self.text = text
        }
    }

    public var problem: Problem? {
        let values = lowers.map(Self.whole)
        for (index, value) in values.enumerated() {
            guard let value else {
                return Problem(index: index, text: "Needs a whole number to start at.")
            }
            if index > 0, let previous = values[index - 1], value <= previous {
                return Problem(
                    index: index,
                    text: "Must start above \(NumberText.field(previous)), where \(names[index - 1]) starts.")
            }
        }
        if !top.trimmingCharacters(in: .whitespaces).isEmpty, let last = values.last ?? nil {
            guard let end = Self.whole(top), end > last else {
                return Problem(
                    index: names.count,
                    text: "\(names[names.count - 1]) must end above \(NumberText.field(last)), or have no end.")
            }
        }
        return nil
    }

    /// Nil while there is a `problem`.
    public var zones: [ZoneRange]? {
        guard problem == nil else { return nil }
        let values = lowers.compactMap(Self.whole)
        return names.indices.map { index in
            ZoneRange(
                name: names[index], lower: values[index],
                upper: index + 1 < values.count ? values[index + 1] : Self.whole(top))
        }
    }

    private static func whole(_ text: String) -> Double? {
        NumberText.parse(text).flatMap { $0 == $0.rounded() ? $0 : nil }
    }
}

extension UpdateZoneOverridesBody {
    /// Only the sides that were edited: sending a side makes it custom.
    public static func changes(
        power: ZoneDraft, hr: ZoneDraft, from saved: ZonesResponse
    ) -> UpdateZoneOverridesBody? {
        var body = UpdateZoneOverridesBody()
        if power != ZoneDraft(saved.powerZones) {
            guard let zones = power.zones else { return nil }
            body.powerZones = .set(zones)
        }
        if hr != ZoneDraft(saved.hrZones) {
            guard let zones = hr.zones else { return nil }
            body.hrZones = .set(zones)
        }
        return body == UpdateZoneOverridesBody() ? nil : body
    }
}

extension ZoneRange {
    /// "143–195 W", or "390+ W" for the open top zone.
    public func rangeText(unit: String) -> String {
        guard let upper else { return "\(NumberText.field(lower))+ \(unit)" }
        return "\(NumberText.field(lower))–\(NumberText.field(upper)) \(unit)"
    }
}

extension ZonesResponse {
    public var isEmpty: Bool { powerZones.isEmpty && hrZones.isEmpty }

    /// Where the zones come from.
    public var sourceText: String? {
        guard source != .none else { return nil }
        let custom = powerZonesOverridden || hrZonesOverridden ? " · Custom" : ""
        return (source == .profile ? "From profile" : "Estimated from your rides") + custom
    }
}
