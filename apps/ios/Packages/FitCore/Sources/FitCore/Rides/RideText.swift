import FitAPI
import Foundation

/// A time within a ride: "4:05" or "1:04:05".
public func elapsedText(_ seconds: Double) -> String {
    let total = Int(seconds.rounded(.down))
    let (hours, minutes, rest) = (total / 3600, total % 3600 / 60, total % 60)
    func padded(_ value: Int) -> String { value < 10 ? "0\(value)" : "\(value)" }
    return hours > 0 ? "\(hours):\(padded(minutes)):\(padded(rest))" : "\(minutes):\(padded(rest))"
}

/// A ride as plain text, to paste somewhere else. The same text as the web
/// app's copy box, whatever language the phone speaks.
public func rideText(_ summary: ActivitySummary, intervals: [Interval]) -> String {
    func text(_ value: Double?, or missing: String = "N/A") -> String { value.map(jsText) ?? missing }
    func rounded(_ value: Double?) -> String { value == nil || value == 0 ? "N/A" : jsText(value!.jsRounded) }

    let weekday = CalendarDay(summary.date).formatted(.dateTime.weekday(.wide), Locale(identifier: "en_US"))
    var lines = [
        "- Date: \(summary.date) (\(weekday))",
        "- Peak 1min Power: \(text(summary.peak1minPower))",
        "- Peak 5min Power: \(text(summary.peak5minPower))",
        "",
        "- total_timer_time: \(rounded(summary.totalTimerTime))",
        "- total_distance_km: \(text(summary.totalDistanceKm))",
        "- avg_power: \(text(summary.avgPower))",
        "- normalized_power: \(text(summary.normalizedPower))",
        "- max_power: \(text(summary.maxPower))",
        "- avg_heartRate: \(text(summary.avgHeartRate))",
        "- max_heartRate: \(text(summary.maxHeartRate))",
        "- avg_cadence: \(text(summary.avgCadence))",
        "- normalized_cadence: \(text(summary.normalizedCadence))",
        "- total_work: \(rounded(summary.totalWork))",
    ]
    if !intervals.isEmpty {
        lines += ["", "Intervals:"]
        lines += intervals.enumerated().map { index, interval in
            let effort =
                "\(text(interval.avgPower, or: "—"))W \(text(interval.avgHeartRate, or: "—"))bpm "
                + "\(text(interval.avgCadence, or: "—"))rpm"
            return "  \(index + 1). \(elapsedText(interval.startSeconds)) | \(elapsedText(interval.duration)) | \(effort)"
        }
    }
    return lines.joined(separator: "\n")
}

/// A number as JavaScript prints it: no decimals when there are none.
private func jsText(_ value: Double) -> String {
    value == value.rounded() && abs(value) < 1e15 ? String(Int(value)) : "\(value)"
}
