import FitAPI

/// How steep a part of a track is, in the steps the map draws.
public enum GradientBand: Int, CaseIterable, Sendable {
    case easy, moderate, hard, steep

    /// - Parameter gradient: percent.
    public init(gradient: Double) {
        self = gradient < 4 ? .easy : gradient < 8 ? .moderate : gradient < 12 ? .hard : .steep
    }

    public var label: String {
        switch self {
        case .easy: "< 4 %"
        case .moderate: "4–8 %"
        case .hard: "8–12 %"
        case .steep: "≥ 12 %"
        }
    }
}

public struct TrackPoint: Hashable, Sendable {
    public var latitude: Double
    public var longitude: Double
    public var gradient: Double

    /// Nil for a record without a position.
    public init?(_ record: StoredRecord) {
        guard let lat = record.lat, let lng = record.lng else { return nil }
        self.init(latitude: lat, longitude: lng, gradient: record.gradient ?? 0)
    }

    public init(latitude: Double, longitude: Double, gradient: Double) {
        self.latitude = latitude
        self.longitude = longitude
        self.gradient = gradient
    }
}

/// A part of a track in one gradient band. Neighbours share their joint point.
public struct TrackSegment: Hashable, Sendable {
    public let band: GradientBand
    public fileprivate(set) var points: [TrackPoint]

    public static func segments(_ points: [TrackPoint]) -> [TrackSegment] {
        var segments: [TrackSegment] = []
        for (a, b) in zip(points, points.dropFirst()) {
            let band = GradientBand(gradient: (a.gradient + b.gradient) / 2)
            if segments.last?.band == band {
                segments[segments.count - 1].points.append(b)
            } else {
                segments.append(TrackSegment(band: band, points: [a, b]))
            }
        }
        return segments
    }
}
