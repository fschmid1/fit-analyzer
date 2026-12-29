import FitAPI
import Foundation

extension WorkoutTarget {
    /// "95–105% FTP".
    public var label: String {
        let name =
            switch metric {
            case .power: "FTP"
            case .hr: "LTHR"
            default: metric.rawValue
            }
        guard let range else { return "\(jsNumber(pct))% \(name)" }
        return "\(jsNumber(range.low))–\(jsNumber(range.high))% \(name)"
    }

    /// The watts behind a power target: "150 W" or "200–213 W". Nil for other
    /// targets and while the FTP is unknown.
    public func watts(ftp: Double?) -> String? {
        guard metric == .power, let ftp, ftp > 0 else { return nil }
        func watts(_ percent: Double) -> String { jsNumber((percent / 100 * ftp).jsRounded) }
        guard let range else { return "\(watts(pct)) W" }
        return "\(watts(range.low))–\(watts(range.high)) W"
    }
}

extension WorkoutStepKind {
    public var label: String {
        switch self {
        case .warmup: "Warm-up"
        case .interval: "Interval"
        case .recovery: "Recovery"
        case .cooldown: "Cool-down"
        case .free: "Free"
        default: rawValue
        }
    }
}

extension WorkoutStep {
    /// "8 min".
    public var durationLabel: String { "\(jsNumber(durationMinutes)) min" }

    /// "4 min @ 50% FTP (130 W), Recovery, spin easy". The kind of an interval
    /// is left out: it is also what the server says when it does not know.
    public func summary(ftp: Double?) -> String {
        var text = durationLabel
        if let target {
            text += " @ \(target.label)"
            if let watts = target.watts(ftp: ftp) { text += " (\(watts))" }
        }
        if kind != .interval { text += ", \(kind.label)" }
        if let note { text += ", \(note)" }
        return text
    }
}

extension [WorkoutStepItem] {
    /// All steps with their repeats, in whole minutes.
    public var totalMinutes: Double {
        reduce(0) { total, item in
            switch item {
            case .step(let step): total + step.durationMinutes
            case .repeat(let set):
                total + Double(set.repeat) * set.steps.reduce(0) { $0 + $1.durationMinutes }
            case .unknown: total
            }
        }.jsRounded
    }

    /// The workout as consecutive steps, with repeats written out. A set
    /// repeated more than `maxCopies` times is drawn as fewer, longer copies, so
    /// that a drawing stays light and the total time stays right.
    public func segments(maxCopies: Int = 10) -> [WorkoutSegment] {
        var segments: [WorkoutSegment] = []
        var clock = 0.0
        func add(_ step: WorkoutStep, scale: Double) {
            let minutes = step.durationMinutes * scale
            segments.append(WorkoutSegment(id: segments.count, step: step, start: clock, minutes: minutes))
            clock += minutes
        }
        for item in self {
            switch item {
            case .step(let step): add(step, scale: 1)
            case .repeat(let set):
                let copies = Swift.min(Swift.max(set.repeat, 0), maxCopies)
                for _ in 0..<copies {
                    for step in set.steps { add(step, scale: Double(set.repeat) / Double(copies)) }
                }
            case .unknown: break
            }
        }
        return segments
    }
}

/// One step on the workout's time axis.
public struct WorkoutSegment: Hashable, Sendable, Identifiable {
    public let id: Int
    public let step: WorkoutStep
    /// Minutes since the start of the workout.
    public let start: Double
    public let minutes: Double

    public var end: Double { start + minutes }
}

extension [WorkoutSegment] {
    public func segment(at minute: Double) -> WorkoutSegment? {
        first { minute >= $0.start && minute < $0.end }
    }
}

/// A number as JavaScript prints it: without ".0".
private func jsNumber(_ value: Double) -> String {
    value == value.rounded() && abs(value) < 1e15 ? String(Int(value)) : String(value)
}
