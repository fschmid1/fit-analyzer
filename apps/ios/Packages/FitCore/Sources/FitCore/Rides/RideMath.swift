import FitAPI
import Foundation

// Ported from packages/shared/src/power.ts and intervals.ts and
// apps/web/src/lib/stats.ts. apps/web/src/lib/iosRideMath.test.ts exports what
// those return, and the tests here compare. Records are sorted by time.

/// Averages of a part of a ride. Coasting, a cadence of zero, does not count.
public struct RideStats: Hashable, Sendable, Codable {
    public var avgPower: Double?
    public var normalizedPower: Double?
    public var avgHeartRate: Double?
    public var avgCadence: Double?
    public var normalizedCadence: Double?
    /// Seconds without coasting.
    public var duration = 0.0

    public init(_ records: ArraySlice<StoredRecord>) {
        guard !records.isEmpty else { return }
        let pedalled = records.filter { $0.cadence != 0 }
        avgPower = Self.average(pedalled, \.power)
        normalizedPower = Self.normalized(records, \.power)
        avgHeartRate = Self.average(pedalled, \.heartRate)
        avgCadence = Self.average(pedalled, \.cadence)
        normalizedCadence = Self.normalized(records, \.cadence)
        for (record, next) in zip(records, records.dropFirst()) where record.cadence != 0 {
            duration += max(0, next.elapsedSeconds - record.elapsedSeconds)
        }
    }

    private static func average(_ records: [StoredRecord], _ metric: KeyPath<StoredRecord, Double?>) -> Double? {
        let values = records.compactMap { $0[keyPath: metric] }
        return values.isEmpty ? nil : (values.reduce(0, +) / Double(values.count)).jsRounded
    }

    /// The fourth root of the mean fourth power of a 30 s rolling mean. Gaps
    /// count as zero.
    private static func normalized(
        _ records: ArraySlice<StoredRecord>, _ metric: KeyPath<StoredRecord, Double?>
    ) -> Double? {
        let window = 30
        let values = perSecond(records, metric).map { $0 ?? 0 }
        guard values.count >= window else { return nil }
        var sum = values[..<window].reduce(0, +)
        var total = pow(sum / Double(window), 4)
        for index in window..<values.count {
            sum += values[index] - values[index - window]
            total += pow(sum / Double(window), 4)
        }
        let result = pow(total / Double(values.count - window + 1), 0.25)
        return result > 0 ? result.jsRounded : nil
    }
}

/// One value per second from the first record on. A second without a sample
/// keeps the last known value.
func perSecond(_ records: ArraySlice<StoredRecord>, _ metric: KeyPath<StoredRecord, Double?>) -> [Double?] {
    guard let first = records.first, let end = records.last else { return [] }
    let count = max(0, Int((end.elapsedSeconds - first.elapsedSeconds).rounded(.down)) + 1)
    var values: [Double?] = []
    values.reserveCapacity(count)
    var next = records.startIndex
    var latest: Double?
    for second in 0..<count {
        let now = first.elapsedSeconds + Double(second)
        while next < records.endIndex, records[next].elapsedSeconds <= now + 0.5 {
            latest = records[next][keyPath: metric] ?? latest
            next += 1
        }
        values.append(latest)
    }
    return values
}

extension [StoredRecord] {
    /// The records from one second to another, both included.
    public func between(_ start: Double, _ end: Double) -> ArraySlice<StoredRecord> {
        let from = partitioningIndex { $0.elapsedSeconds >= start }
        let to = partitioningIndex { $0.elapsedSeconds > end }
        return from < to ? self[from..<to] : []
    }
}

extension RandomAccessCollection where Index == Int {
    /// The first index whose element satisfies a condition that, once true,
    /// stays true for the rest.
    func partitioningIndex(where condition: (Element) -> Bool) -> Int {
        var low = startIndex
        var high = endIndex
        while low < high {
            let middle = low + (high - low) / 2
            if condition(self[middle]) { high = middle } else { low = middle + 1 }
        }
        return low
    }
}

// MARK: - Intervals of a ride

extension Interval {
    /// The interval from one second to another, with its averages.
    init(_ records: [StoredRecord], index: Int, start: Double, end: Double, duration: Double? = nil) {
        let stats = RideStats(records.between(start, end))
        self.init(
            index: index, startSeconds: start, endSeconds: end, avgPower: stats.avgPower,
            normalizedPower: stats.normalizedPower, avgHeartRate: stats.avgHeartRate, avgCadence: stats.avgCadence,
            normalizedCadence: stats.normalizedCadence, duration: duration ?? stats.duration)
    }
}

/// Everything a ride shows about intervals, from its two editable inputs.
public struct RideIntervals: Hashable, Sendable {
    /// The interval length as typed, in minutes.
    public let minutes: String
    /// Pairs of start and end seconds.
    public let customRanges: [[Double]]
    /// One for each lap after the first, which is the way to the start.
    public let laps: [Interval]
    /// In the order of `customRanges`.
    public let custom: [Interval]

    public var all: [Interval] { laps + custom }

    public init(records: [StoredRecord], laps: [LapMarker], minutes: String, customRanges: [[Double]]) {
        let customRanges = customRanges.filter { $0.count == 2 }
        self.minutes = minutes
        self.customRanges = customRanges
        let length = Self.seconds(minutes: minutes)
        if laps.count >= 2, length > 0, let last = records.last {
            self.laps = laps.dropFirst().enumerated().map { index, lap in
                Interval(
                    records, index: index, start: lap.startSeconds,
                    end: min(lap.startSeconds + length, last.elapsedSeconds))
            }
        } else {
            self.laps = []
        }
        custom = customRanges.enumerated().map { Interval(records, index: $0, start: $1[0], end: $1[1]) }
    }

    /// The typed length in seconds; 0 when it is empty or unusable.
    public static func seconds(minutes: String) -> Double {
        guard let value = Double(jsPrefix: minutes), value > 0 else { return 0 }
        return (value * 60).jsRounded
    }
}

extension Double {
    /// The number a text starts with, like JavaScript's `parseFloat`.
    public init?(jsPrefix text: String) {
        guard let match = text.prefixMatch(of: /\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/) else { return nil }
        self.init(String(match.1))
    }
}

// MARK: - Finding efforts

public struct IntervalSearch: Hashable, Sendable {
    /// Watts an effort has to hold. Not its average: short dips are bridged.
    public var minPower = 200.0
    public var minSeconds = 10.0
    /// Seconds a dip may last without ending the effort.
    public var coastingSeconds = 5.0

    public init() {}

    public init(minPower: Double, minSeconds: Double, coastingSeconds: Double) {
        self.minPower = minPower
        self.minSeconds = minSeconds
        self.coastingSeconds = coastingSeconds
    }

    /// Below this part of `minPower` an effort counts as interrupted.
    private static let exitRatio = 0.85
    /// Longest time below `minPower`, even above the exit threshold.
    private static let maxSoftGap = 30

    /// The efforts of a ride: stretches that hold `minPower` for `minSeconds`.
    public func intervals(in records: [StoredRecord]) -> [Interval] {
        guard let first = records.first, minPower > 0, minSeconds > 0 else { return [] }
        var found: [Interval] = []
        for run in runs(Self.smoothed(perSecond(records[...], \.power))) {
            // One sample a second, so both ends count.
            let duration = Double(run.count)
            guard duration >= minSeconds else { continue }
            let start = first.elapsedSeconds + Double(run.lowerBound)
            let end = first.elapsedSeconds + Double(run.upperBound)
            guard !records.between(start, end).isEmpty else { continue }
            found.append(Interval(records, index: found.count, start: start, end: end, duration: duration))
        }
        return found
    }

    private func runs(_ values: [Double]) -> [ClosedRange<Int>] {
        var runs: [ClosedRange<Int>] = []
        var start: Int?
        var lastAbove = 0
        var lastAboveExit = 0
        for (second, value) in values.enumerated() {
            if value >= minPower {
                if start == nil { start = second }
                lastAbove = second
                lastAboveExit = second
                continue
            }
            guard let begun = start else { continue }
            if value >= minPower * Self.exitRatio { lastAboveExit = second }
            if second - lastAbove > Self.maxSoftGap || Double(second - lastAboveExit) > max(0, coastingSeconds) {
                runs.append(begun...lastAbove)
                start = nil
            }
        }
        if let start { runs.append(start...lastAbove) }
        return runs
    }

    /// A rolling median over five seconds, which neither a spike nor a short
    /// gap gets through. Gaps count as zero.
    private static func smoothed(_ values: [Double?]) -> [Double] {
        values.indices.map { index in
            let window = values[max(0, index - 2)...min(values.count - 1, index + 2)].map { $0 ?? 0 }.sorted()
            let middle = window.count / 2
            return window.count.isMultiple(of: 2) ? (window[middle - 1] + window[middle]) / 2 : window[middle]
        }
    }
}
