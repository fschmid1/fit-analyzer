import FitAPI
import Foundation

/// The heatmap's points as one track per ride, with only the points a line
/// needs. Hundreds of rides become few enough points to draw and to cache.
public struct RideTracks: Codable, Equatable, Sendable {
    /// How many points the server sent.
    public let pointCount: Int
    /// Per ride its unbroken stretches.
    public let rides: [[[HeatmapPoint]]]

    /// A wider hole in the recording, such as a train ride, is not a line.
    private static let maxGap = 1000.0
    private static let maxPoints = 60_000

    public init(_ response: HeatmapResponse) {
        self.init(response, maxPoints: Self.maxPoints)
    }

    init(_ response: HeatmapResponse, maxPoints: Int) {
        pointCount = response.points.count
        let tracks = Self.rides(response).map(Self.stretches)
        var tolerance = 8.0
        var simplified = tracks
        repeat {
            simplified = tracks.map { $0.map { Self.simplify($0, tolerance: tolerance) } }
            tolerance *= 2
        } while simplified.joined().reduce(0, { $0 + $1.count }) > maxPoints && tolerance < 200
        rides = simplified.filter { !$0.isEmpty }
    }

    private static func rides(_ response: HeatmapResponse) -> [ArraySlice<HeatmapPoint>] {
        let points = response.points
        let starts = Set(response.rideStarts ?? []).union([0]).filter { points.indices.contains($0) }.sorted()
        return starts.indices.map { index in
            points[starts[index]..<(index + 1 < starts.count ? starts[index + 1] : points.count)]
        }
    }

    private static func stretches(_ ride: ArraySlice<HeatmapPoint>) -> [[HeatmapPoint]] {
        var stretches: [[HeatmapPoint]] = []
        for point in ride {
            if let last = stretches.last?.last, last.meters(to: point) <= maxGap {
                stretches[stretches.count - 1].append(point)
            } else {
                stretches.append([point])
            }
        }
        return stretches.filter { $0.count > 1 }
    }

    /// Ramer-Douglas-Peucker: drops every point closer than `tolerance` metres
    /// to the line that remains.
    static func simplify(_ track: [HeatmapPoint], tolerance: Double) -> [HeatmapPoint] {
        guard track.count > 2 else { return track }
        // Flat metres are exact enough at the size of a ride.
        let perDegree = 111_195.0
        let width = perDegree * cos(track[0].lat * .pi / 180)
        let flat = track.map { (x: $0.lng * width, y: $0.lat * perDegree) }
        var keep = [Bool](repeating: false, count: track.count)
        keep[0] = true
        keep[track.count - 1] = true
        var open = [(0, track.count - 1)]
        while let (first, last) = open.popLast() {
            guard last - first > 1 else { continue }
            let (a, b) = (flat[first], flat[last])
            let (dx, dy) = (b.x - a.x, b.y - a.y)
            let length = dx * dx + dy * dy
            var farthest = (index: first, distance: 0.0)
            for index in first + 1..<last {
                let p = flat[index]
                let along = length > 0 ? min(1, max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
                let (ex, ey) = (p.x - a.x - along * dx, p.y - a.y - along * dy)
                let distance = ex * ex + ey * ey
                if distance > farthest.distance { farthest = (index, distance) }
            }
            guard farthest.distance > tolerance * tolerance else { continue }
            keep[farthest.index] = true
            open.append((first, farthest.index))
            open.append((farthest.index, last))
        }
        return track.indices.filter { keep[$0] }.map { track[$0] }
    }
}

extension HeatmapPoint {
    /// The great-circle distance, computed like `haversineMeters` of the web app.
    func meters(to other: HeatmapPoint) -> Double {
        let rad = Double.pi / 180
        let sinLat = sin((other.lat - lat) * rad / 2)
        let sinLng = sin((other.lng - lng) * rad / 2)
        let h = sinLat * sinLat + cos(lat * rad) * cos(other.lat * rad) * sinLng * sinLng
        return 2 * 6_371_000 * asin(h.squareRoot())
    }
}
