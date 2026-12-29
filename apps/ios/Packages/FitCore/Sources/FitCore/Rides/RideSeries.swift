import FitAPI
import Foundation

public enum RideMetric: Int, CaseIterable, Sendable, Identifiable {
    case power, heartRate, cadence, speed, gradient

    public var id: Self { self }

    var path: KeyPath<StoredRecord, Double?> & Sendable {
        switch self {
        case .power: \.power
        case .heartRate: \.heartRate
        case .cadence: \.cadence
        case .speed: \.speed
        case .gradient: \.gradient
        }
    }
}

public struct ChartPoint: Hashable, Sendable {
    public let seconds: Double
    public let value: Double
}

/// The vertical axis of one metric.
public struct ValueAxis: Hashable, Sendable {
    public let domain: ClosedRange<Double>

    /// Fits what is shown, in round numbers.
    init(_ metric: RideMetric, _ points: [ChartPoint]) {
        let low = points.lazy.map(\.value).min() ?? 0
        let high = points.lazy.map(\.value).max() ?? 0
        func down(_ value: Double, to step: Double) -> Double { (value / step).rounded(.down) * step }
        func up(_ value: Double, to step: Double) -> Double { (value / step).rounded(.up) * step }
        switch metric {
        case .power: domain = 0...max(50, up(high * 1.1, to: 50))
        case .gradient: domain = min(-5, down(min(low, 0) * 1.2, to: 5))...max(5, up(max(high, 0) * 1.2, to: 5))
        case .heartRate, .cadence, .speed:
            let bottom = max(0, down(low * 0.9, to: 10))
            domain = bottom...max(bottom + 10, up(high * 1.1, to: 10))
        }
    }
}

/// The records of a ride by metric, for charts that show any part of it.
public struct RideSeries: Sendable, Equatable {
    /// Marks a chart gets per metric. More are not visible on a phone.
    public static let resolution = 300

    public let seconds: [Double]
    /// The metrics the ride has any value of.
    public let metrics: [RideMetric]
    private let values: [RideMetric: [Double?]]

    public init(_ records: [StoredRecord]) {
        seconds = records.map(\.elapsedSeconds)
        var values: [RideMetric: [Double?]] = [:]
        for metric in RideMetric.allCases {
            let column = records.map { $0[keyPath: metric.path] }
            if column.contains(where: { $0 != nil }) { values[metric] = column }
        }
        self.values = values
        metrics = RideMetric.allCases.filter { values[$0] != nil }
    }

    /// The whole ride.
    public var bounds: ClosedRange<Double> {
        guard let first = seconds.first, let last = seconds.last, first <= last else { return 0...0 }
        return first...last
    }

    public func value(_ metric: RideMetric, at index: Int) -> Double? {
        guard let column = values[metric], column.indices.contains(index) else { return nil }
        return column[index]
    }

    /// The record closest to a time.
    public func index(near time: Double) -> Int {
        let after = seconds.partitioningIndex { $0 >= time }
        guard after > 0 else { return 0 }
        guard after < seconds.count else { return seconds.count - 1 }
        return seconds[after] - time < time - seconds[after - 1] ? after : after - 1
    }

    /// A line through a part of the ride. Where it has more records than marks
    /// fit, each mark is the mean of a few, always of the same ones, so that the
    /// line does not flicker while the window moves.
    public func points(
        _ metric: RideMetric, in window: ClosedRange<Double>, resolution: Int = RideSeries.resolution
    ) -> [ChartPoint] {
        guard let column = values[metric], resolution > 0 else { return [] }
        let first = seconds.partitioningIndex { $0 >= window.lowerBound }
        let last = seconds.partitioningIndex { $0 > window.upperBound }
        // One more on each side, so that the line runs to the edges.
        let shown = max(0, first - 1)..<min(seconds.count, last + 1)
        guard shown.count > resolution else {
            return shown.compactMap { index in column[index].map { ChartPoint(seconds: seconds[index], value: $0) } }
        }

        let width = (window.upperBound - window.lowerBound) / Double(resolution)
        var points: [ChartPoint] = []
        points.reserveCapacity(resolution + 2)
        var bucket = -Double.infinity
        var (time, sum, count) = (0.0, 0.0, 0.0)
        func close() {
            if count > 0 { points.append(ChartPoint(seconds: time / count, value: sum / count)) }
        }
        for index in shown {
            guard let value = column[index] else { continue }
            let own = (seconds[index] / width).rounded(.down)
            if own != bucket {
                close()
                bucket = own
                (time, sum, count) = (0, 0, 0)
            }
            time += seconds[index]
            sum += value
            count += 1
        }
        close()
        return points
    }

    public func axis(_ metric: RideMetric, _ points: [ChartPoint]) -> ValueAxis { ValueAxis(metric, points) }
}

/// The part of a ride a chart shows. It never leaves the ride.
public struct ChartWindow: Hashable, Sendable {
    /// Seconds below which there is nothing more to see.
    static let minSpan = 5.0

    public let bounds: ClosedRange<Double>
    public private(set) var range: ClosedRange<Double>

    public init(_ bounds: ClosedRange<Double>) {
        self.bounds = bounds
        range = bounds
    }

    public var span: Double { range.upperBound - range.lowerBound }
    public var isZoomed: Bool { range != bounds }

    public mutating func reset() { range = bounds }

    public mutating func show(_ wanted: ClosedRange<Double>) {
        let middle = (wanted.lowerBound + wanted.upperBound) / 2
        let span = wanted.upperBound - wanted.lowerBound
        place(start: middle - max(span, Self.minSpan) / 2, span: span)
    }

    /// Shows `span` seconds so that `time` is at `fraction` of the width, which
    /// is where the fingers are.
    public mutating func show(span: Double, with time: Double, at fraction: Double) {
        let span = clamped(span)
        place(start: time - span * fraction, span: span)
    }

    public mutating func center(on time: Double) { place(start: time - span / 2, span: span) }

    public mutating func move(startingAt start: Double) { place(start: start, span: span) }

    public func time(at fraction: Double) -> Double { range.lowerBound + span * min(1, max(0, fraction)) }

    /// Where a time is, as a part of the width. Outside 0...1 when not shown.
    public func fraction(of time: Double) -> Double { span > 0 ? (time - range.lowerBound) / span : 0 }

    private func clamped(_ span: Double) -> Double {
        let full = bounds.upperBound - bounds.lowerBound
        let span = max(span, Self.minSpan)
        // Almost everything is everything.
        return span >= full - 1 ? full : span
    }

    private mutating func place(start: Double, span: Double) {
        let span = clamped(span)
        let start = min(max(start, bounds.lowerBound), bounds.upperBound - span)
        range = start...max(start, start + span)
        if span >= bounds.upperBound - bounds.lowerBound { range = bounds }
    }
}

/// Round times for the horizontal axis, `count` at most.
public func timeTicks(in range: ClosedRange<Double>, count: Int) -> [Double] {
    let steps: [Double] = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400]
    let span = range.upperBound - range.lowerBound
    guard count > 0, let step = steps.first(where: { span / $0 < Double(count) }) else { return [] }
    let first = (range.lowerBound / step).rounded(.up) * step
    return Array(stride(from: first, through: range.upperBound, by: step))
}
