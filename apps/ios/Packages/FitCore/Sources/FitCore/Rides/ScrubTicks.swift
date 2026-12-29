/// The times of a ride a finger can feel: where intervals and marked parts
/// begin and end.
public struct ChartEdges: Equatable, Sendable {
    /// Sorted, each the time of a record, so that a finger can be exactly there.
    public let times: [Double]

    public init(_ times: [Double] = [], in series: RideSeries) {
        guard !series.seconds.isEmpty else {
            self.times = []
            return
        }
        self.times = Set(times.map { series.seconds[series.index(near: $0)] }).sorted()
    }

    /// The edge closest to a time, if it is not further than `distance`.
    public func nearest(to time: Double, within distance: Double) -> Double? {
        let after = times.partitioningIndex { $0 >= time }
        let around = [after - 1, after].filter(times.indices.contains).map { times[$0] }
        guard let nearest = around.min(by: { abs($0 - time) < abs($1 - time) }), abs(nearest - time) <= distance
        else { return nil }
        return nearest
    }

    /// Whether a move arrives at an edge or passes one. Leaving one does not count.
    func isMet(from start: Double, to end: Double) -> Bool {
        let next = times.partitioningIndex { start < end ? $0 > start : $0 >= end }
        guard times.indices.contains(next), start != end else { return false }
        return start < end ? times[next] <= end : times[next] < start
    }
}

/// What a finger that moves through a chart should feel.
public enum ScrubTick: Equatable, Sendable {
    /// Another small part of the shown window.
    case step
    case edge

    /// Steps in the width of the chart, about nine points each on a phone.
    static let steps = 40.0

    public static func between(
        _ start: Double, _ end: Double, in window: ChartWindow, edges: ChartEdges
    ) -> ScrubTick? {
        if edges.isMet(from: start, to: end) { return .edge }
        let step = window.span / steps
        guard step > 0 else { return nil }
        return (start / step).rounded(.down) == (end / step).rounded(.down) ? nil : .step
    }
}
