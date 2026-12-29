import FitAPI
import Foundation

/// One health value now, as the grid shows it.
public struct HealthTile: Identifiable, Equatable, Sendable {
    public let title: String
    /// Nil without data.
    public let value: String?
    public let status: HealthMetricStatus?
    /// Where the value is within the usual span, 0 to 1. Only for metrics that
    /// have one.
    public let gauge: Double?

    public var id: String { title }

    public var statusText: String? {
        switch status {
        case nil: nil
        case .normal: "Normal"
        case .lower: "Lower"
        case .higher: "Higher"
        case .elevated: "Elevated"
        case let other?: other.rawValue
        }
    }

    public static func tiles(_ health: HealthData) -> [HealthTile] {
        func tile(_ title: String, _ metric: HealthMetric?, _ unit: String, span: ClosedRange<Double>? = nil) -> Self {
            guard let value = metric?.current else { return Self(title: title, value: nil, status: nil, gauge: nil) }
            return Self(
                title: title, value: "\(NumberText.figure(value)) \(unit)", status: metric?.status,
                gauge: span.map { position(of: value, in: $0) })
        }
        return [
            tile("Resting HR", health.rhr, "bpm"),
            tile("HRV", health.hrv, "ms"),
            tile("Respiration", health.respiratoryRate, "rpm", span: 8...24),
            tile("SpO₂", health.spo2, "%", span: 90...100),
            tile("Temperature", health.temperature, "°C", span: 35...39),
            Self(title: "Sleep", value: health.sleep?.recentNights.first?.durationFormatted, status: nil, gauge: nil),
        ]
    }

    static func position(of value: Double, in span: ClosedRange<Double>) -> Double {
        (min(max(value, span.lowerBound), span.upperBound) - span.lowerBound) / (span.upperBound - span.lowerBound)
    }
}

/// A health value over time.
public enum HealthTrend: String, CaseIterable, Identifiable, Sendable {
    case rhr, hrv, respiratoryRate, spo2, temperature, sleepDuration, sleepEfficiency

    public struct Point: Equatable, Sendable, Identifiable {
        public let date: Date
        public let value: Double
        public var id: Date { date }
    }

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .rhr: "Resting HR"
        case .hrv: "HRV"
        case .respiratoryRate: "Respiration"
        case .spo2: "SpO₂"
        case .temperature: "Temperature"
        case .sleepDuration: "Sleep"
        case .sleepEfficiency: "Sleep efficiency"
        }
    }

    public var unit: String {
        switch self {
        case .rhr: "bpm"
        case .hrv: "ms"
        case .respiratoryRate: "rpm"
        case .spo2, .sleepEfficiency: "%"
        case .temperature: "°C"
        case .sleepDuration: "min"
        }
    }

    private func value(in entry: HealthHistoryEntry) -> Double? {
        switch self {
        case .rhr: entry.rhr
        case .hrv: entry.hrv
        case .respiratoryRate: entry.respiratoryRate
        case .spo2: entry.spo2
        case .temperature: entry.temperature
        case .sleepDuration: entry.sleepDurationMinutes
        case .sleepEfficiency: entry.sleepEfficiencyPercent
        }
    }

    /// The days that have a value, thinned to at most `limit` points. Thinning
    /// keeps the lowest and highest day of each stretch, never an average.
    public func points(
        _ history: [HealthHistoryEntry], limit: Int = 300, in zone: TimeZone = .current
    ) -> [Point] {
        let all = history.compactMap { entry -> Point? in
            guard let value = value(in: entry), let date = CalendarDay.date(entry.date, in: zone) else { return nil }
            return Point(date: date, value: value)
        }
        guard all.count > limit else { return all }
        let size = Int((Double(all.count) / Double(limit / 2)).rounded(.up))
        return stride(from: 0, to: all.count, by: size).flatMap { start -> [Point] in
            let stretch = all[start..<min(start + size, all.count)]
            let lowest = stretch.min { $0.value < $1.value }!
            let highest = stretch.max { $0.value < $1.value }!
            if lowest == highest { return [lowest] }
            return lowest.date < highest.date ? [lowest, highest] : [highest, lowest]
        }
    }
}
