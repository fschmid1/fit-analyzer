import FitAPI
import FitCore
import Foundation

/// The main sleep of a day, put together from all sources.
struct Night: Equatable, Sendable {
    /// The day it ended on, YYYY-MM-DD where the athlete woke up.
    let day: String
    let sleep: HealthSyncSleep
    let end: Date
    /// When the athlete slept, for the heart rate. Short interruptions are in it.
    let asleep: [DateInterval]

    /// Getting up for less than this does not end a night. The Watch writes
    /// such a night as several sessions.
    private static let longestBreak: TimeInterval = 2 * 3600
    /// Sleep that begins and ends in one day is a nap up to this length.
    private static let longestNap: TimeInterval = 3 * 3600
    private static let earliestNapHour = 9
    /// Too short to change the heart rate of a night, but not the number of
    /// intervals HealthKit has to look through.
    private static let shortBreak: TimeInterval = 10 * 60

    /// Naps are left out: they would move the time of waking and make a day
    /// without a recorded night look like one with an hour of sleep.
    static func byDay(_ samples: [SleepSample], zone: TimeZone) -> [String: Night] {
        let samples = samples.filter { $0.start < $0.end }
        let sleep = samples.filter { $0.stage != .inBed }.sorted { $0.start < $1.start }
        let inBed = samples.filter { $0.stage == .inBed }.map { DateInterval(start: $0.start, end: $0.end) }
        var nights: [String: (night: Night, asleep: TimeInterval)] = [:]
        for period in merged(sleep.filter(\.stage.isAsleep).map { DateInterval(start: $0.start, end: $0.end) }, gap: longestBreak) {
            let own = sleep.filter { $0.end > period.start && $0.start < period.end }
            guard let (night, asleep) = make(own, inBed: inBed, zone: zone) else { continue }
            if asleep > nights[night.day]?.asleep ?? 0 { nights[night.day] = (night, asleep) }
        }
        return nights.mapValues(\.night)
    }

    private static func make(
        _ samples: [SleepSample], inBed: [DateInterval], zone: TimeZone
    ) -> (Night, TimeInterval)? {
        let segments = resolve(samples)
        let asleep = segments.filter(\.stage.isAsleep)
        guard let first = asleep.first, let last = asleep.last else { return nil }
        let zone = last.zone ?? zone
        func total(_ segments: [SleepSample]) -> TimeInterval {
            segments.reduce(0) { $0 + $1.end.timeIntervalSince($1.start) }
        }
        func minutes(_ seconds: TimeInterval) -> Double { (seconds / 60).rounded() }
        func minutes(_ stage: SleepSample.Stage) -> Double { minutes(total(asleep.filter { $0.stage == stage })) }

        let duration = total(asleep)
        let calendar = CalendarDay.calendar(in: zone)
        if duration < longestNap, calendar.isDate(first.start, inSameDayAs: last.end),
            calendar.component(.hour, from: first.start) >= earliestNapHour
        {
            return nil
        }

        let awake = segments.filter { $0.stage == .awake && $0.start >= first.start && $0.end <= last.end }
        let night = DateInterval(start: first.start, end: last.end)
        // Falling asleep and lying awake count as in bed, but only for a source
        // that tells them from sleep.
        let beds = inBed.filter { $0.intersects(night) }
        let inBedSeconds: TimeInterval? =
            beds.isEmpty && awake.isEmpty
            ? nil
            : merged(beds + (asleep + awake).map { DateInterval(start: $0.start, end: $0.end) })
                .reduce(0) { $0 + $1.duration }
        let stages =
            asleep.contains(where: \.stage.isStaged)
            ? SleepStages(
                awakeMinutes: minutes(total(awake)), lightMinutes: minutes(.core), deepMinutes: minutes(.deep),
                remMinutes: minutes(.rem)) : nil
        let sleep = HealthSyncSleep(
            durationMinutes: minutes(duration), inBedMinutes: inBedSeconds.map(minutes), stages: stages,
            start: Timestamp(first.start), end: Timestamp(last.end))
        guard let sleep = sleep.plausible else { return nil }
        return (
            Night(
                day: CalendarDay.string(last.end, in: zone), sleep: sleep, end: last.end,
                asleep: merged(asleep.map { DateInterval(start: $0.start, end: $0.end) }, gap: shortBreak)),
            duration
        )
    }

    /// One stage at a time. Where sources overlap, the one that tells stages
    /// counts, or else the one that saw more sleep. The others only fill what it
    /// did not record, such as the hours after the Watch ran out of battery.
    private static func resolve(_ samples: [SleepSample]) -> [SleepSample] {
        var scores: [String: (staged: TimeInterval, asleep: TimeInterval)] = [:]
        for sample in samples where sample.stage.isAsleep {
            let seconds = sample.end.timeIntervalSince(sample.start)
            scores[sample.source, default: (0, 0)].asleep += seconds
            if sample.stage.isStaged { scores[sample.source]!.staged += seconds }
        }
        // The name last, so that a tie always ends the same way.
        let ranking = scores.keys.sorted { a, b in
            let (left, right) = (scores[a]!, scores[b]!)
            return (left.staged, left.asleep, b) > (right.staged, right.asleep, a)
        }
        let ranks = Dictionary(uniqueKeysWithValues: ranking.enumerated().map { ($1, $0) })
        /// The lowest wins. Some apps lay one plain sample over a whole night
        /// that they also describe in detail.
        func rank(_ sample: SleepSample) -> (Int, Int) {
            let detail =
                switch sample.stage {
                case .deep: 0
                case .rem: 1
                case .core: 2
                case .awake: 3
                case .asleep, .inBed: 4
                }
            return (ranks[sample.source] ?? ranks.count, detail)
        }

        let edges = Set(samples.flatMap { [$0.start, $0.end] }).sorted()
        var result: [SleepSample] = []
        for (start, end) in zip(edges, edges.dropFirst()) {
            let present = samples.filter { $0.start <= start && $0.end >= end }
            guard var best = present.min(by: { rank($0) < rank($1) }) else { continue }
            if let last = result.last, last.end == start, last.stage == best.stage {
                result[result.count - 1].end = end
                result[result.count - 1].zone = best.zone ?? last.zone
            } else {
                best.start = start
                best.end = end
                result.append(best)
            }
        }
        return result
    }

    /// Joins what overlaps or is at most `gap` apart.
    static func merged(_ intervals: [DateInterval], gap: TimeInterval = 0) -> [DateInterval] {
        var result: [DateInterval] = []
        for interval in intervals.sorted(by: { $0.start < $1.start }) {
            if let last = result.last, interval.start.timeIntervalSince(last.end) <= gap {
                result[result.count - 1].end = max(last.end, interval.end)
            } else {
                result.append(interval)
            }
        }
        return result
    }
}
