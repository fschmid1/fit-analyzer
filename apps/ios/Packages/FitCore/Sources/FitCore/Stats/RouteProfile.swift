import FitAPI
import Foundation

/// An event's route: its climbs, and the track coloured by how steep it is.
public struct RouteProfile: Equatable, Sendable {
    public struct Elevation: Equatable, Sendable {
        public let distanceMeters: Double
        public let gainMeters: Double
        public let lowest: Double
        public let highest: Double
        /// For the chart: kilometres from the start and metres above sea level.
        public let samples: [Sample]
    }

    public struct Sample: Equatable, Identifiable, Sendable {
        public let kilometers: Double
        public let elevation: Double
        public var id: Double { kilometers }
    }

    public let track: [TrackPoint]
    /// Nil when the route has no elevation.
    public let elevation: Elevation?

    /// - Parameter coordinates: [lat, lng] or [lat, lng, elevation].
    public init?(_ coordinates: [[Double]], sampleLimit: Int = 200) {
        let points = coordinates.filter { $0.count >= 2 }
        guard points.count > 1 else { return nil }
        let track = points.map { HeatmapPoint(lat: $0[0], lng: $0[1]) }
        let heights = points.map { $0.count > 2 ? $0[2] : nil }

        var gradients = [0.0]
        var (distance, gain) = (0.0, 0.0)
        var samples: [Sample] = heights[0].map { [Sample(kilometers: 0, elevation: $0)] } ?? []
        for index in points.indices.dropFirst() {
            guard let height = heights[index], let previous = heights[index - 1] else {
                gradients.append(0)
                continue
            }
            let step = track[index - 1].meters(to: track[index])
            distance += step
            gradients.append(step > 0 ? (height - previous) / step * 100 : 0)
            gain += max(0, height - previous)
            samples.append(Sample(kilometers: distance / 1000, elevation: height))
        }

        self.track = zip(track, gradients).map {
            TrackPoint(latitude: $0.lat, longitude: $0.lng, gradient: $1)
        }

        let known = heights.compactMap { $0 }
        elevation = known.min().map { lowest in
            Elevation(
                distanceMeters: distance, gainMeters: gain, lowest: lowest, highest: known.max() ?? lowest,
                samples: Self.thin(samples, to: sampleLimit))
        }
    }

    /// Every n-th sample and the last one.
    private static func thin(_ samples: [Sample], to limit: Int) -> [Sample] {
        guard samples.count > limit, let last = samples.last else { return samples }
        let step = Int((Double(samples.count) / Double(limit)).rounded(.up))
        let thinned = stride(from: 0, to: samples.count, by: step).map { samples[$0] }
        return thinned.last == last ? thinned : thinned + [last]
    }

    public static func distanceText(_ meters: Double) -> String {
        meters < 1000
            ? "\(Int(meters.jsRounded)) m"
            : "\((meters / 1000).formatted(.number.precision(.fractionLength(1)))) km"
    }
}
