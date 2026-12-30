import FitAPI
import FitCore
import Foundation

/// Works out days and workouts from the samples of a source.
struct HealthDays: Sendable {
    let source: any HealthSource
    let zone: TimeZone

    /// Watching the pulse settle after waking.
    private static let morning: TimeInterval = 30 * 60
    /// A night begins the day before, and may have ended in another timezone.
    private static let margin: TimeInterval = 48 * 3600
    /// Asking for some days too many is cheaper than asking twice.
    private static let longestGap = 7

    /// The days that have any data. `days` can be in any order.
    func days(_ days: Set<String>) async throws -> [HealthSyncDay] {
        var result: [HealthSyncDay] = []
        for run in runs(days) {
            result += try await self.run(run, only: days)
        }
        return result
    }

    private func run(_ run: ClosedRange<String>, only days: Set<String>) async throws -> [HealthSyncDay] {
        async let nights = nights(run)
        async let resting = values(.restingHeartRate, run)
        async let hrv = values(.hrv, run)
        async let respiratoryRate = values(.respiratoryRate, run)
        async let spo2 = values(.spo2, run)
        async let temperature = temperatures(run)
        async let weight = values(.weight, run)

        let slept = try await nights.filter { days.contains($0.key) }
        let heart = try await heartRates(Array(slept.values))
        let all = try await (resting, hrv, respiratoryRate, spo2, temperature, weight)
        return days.filter { run.contains($0) }.sorted().compactMap { day in
            let result = HealthSyncDay(
                date: day, restingHeartRate: all.0[day], sleepHeartRate: heart[day]?.sleep,
                morningHeartRate: heart[day]?.morning, hrvMs: all.1[day], respiratoryRate: all.2[day],
                spo2: all.3[day], temperatureC: all.4[day], weightKg: all.5[day], sleep: slept[day]?.sleep)
            return result == HealthSyncDay(date: day) ? nil : result
        }
    }

    /// Finds the days whose value of one kind is no longer the one that was
    /// sent, and which of these have none now. For deleted samples, which do not
    /// say when they were taken.
    func changed(
        _ kind: HealthKind, in range: ClosedRange<String>, sent: [String: HealthSyncDay]
    ) async throws -> (days: Set<String>, empty: Set<String>) {
        func differing<Value: Equatable>(
            _ now: [String: Value], _ before: (HealthSyncDay) -> Value?
        ) -> (days: Set<String>, empty: Set<String>) {
            let days = Set(now.keys).union(sent.keys).filter { day in
                range.contains(day) && now[day] != sent[day].flatMap(before)
            }
            return (days, days.filter { now[$0] == nil })
        }
        switch kind {
        case .sleep: return differing(try await nights(range).mapValues(\.sleep), \.sleep)
        case .wristTemperature, .bodyTemperature: return differing(try await temperatures(range), \.temperatureC)
        case .restingHeartRate: return differing(try await values(kind, range), \.restingHeartRate)
        case .hrv: return differing(try await values(kind, range), \.hrvMs)
        case .respiratoryRate: return differing(try await values(kind, range), \.respiratoryRate)
        case .spo2: return differing(try await values(kind, range), \.spo2)
        case .weight: return differing(try await values(kind, range), \.weightKg)
        case .workouts, .heartRate: return ([], [])
        }
    }

    struct Workouts {
        /// The newest first.
        var found: [HealthSyncWorkout] = []
        /// The same workout from another app, by its id, with the day of it.
        var twins: [String: String] = [:]
        /// Whose twins these are.
        var preferred: [String: String] = [:]
    }

    /// Those that started on one of the days, without rides.
    func workouts(_ days: Set<String>) async throws -> Workouts {
        var result = Workouts()
        for run in runs(days) {
            let samples = try await source.workouts(in: interval(run)).filter {
                $0.sport != nil && days.contains(CalendarDay.string($0.start, in: zone))
            }
            var kept: [WorkoutSample] = []
            for sample in samples.sorted(by: { $0.isBetter(than: $1) }) {
                guard let workout = HealthSyncWorkout(sample, zone: zone) else { continue }
                if let other = kept.first(where: { $0.isTwin(of: sample) }) {
                    let day = CalendarDay.string(sample.start, in: zone)
                    result.twins[workout.id] = day
                    result.preferred[other.id.uuidString] = day
                } else {
                    kept.append(sample)
                    result.found.append(workout)
                }
            }
        }
        result.found.sort { ($0.date, $0.startTime, $0.id) > ($1.date, $1.startTime, $1.id) }
        return result
    }

    // MARK: - Parts of a day

    private func nights(_ run: ClosedRange<String>) async throws -> [String: Night] {
        Night.byDay(try await source.sleep(in: interval(run, margin: Self.margin)), zone: zone)
    }

    private func heartRates(_ nights: [Night]) async throws -> [String: (sleep: Double?, morning: Double?)] {
        var result: [String: (sleep: Double?, morning: Double?)] = [:]
        for night in nights {
            async let sleep = source.averageHeartRate(during: night.asleep)
            async let morning = source.lowestHeartRate(in: DateInterval(start: night.end, duration: Self.morning))
            result[night.day] = (
                try await sleep?.ifIn(Plausible.heartRate)?.jsRounded(places: 1),
                try await morning?.ifIn(Plausible.heartRate)?.jsRounded(places: 1)
            )
        }
        return result
    }

    private func values(_ kind: HealthKind, _ run: ClosedRange<String>) async throws -> [String: Double] {
        try await source.dailyValues(of: kind, in: interval(run), zone: zone).compactMapValues { value in
            switch kind {
            case .spo2: (value * 100).ifIn(Plausible.spo2)?.jsRounded(places: 1)
            case .weight: value.ifIn(Plausible.weight)?.jsRounded(places: 2)
            case .bodyTemperature: value.ifIn(Plausible.temperature)?.jsRounded(places: 2)
            case .hrv: value.ifIn(Plausible.hrv)?.jsRounded(places: 1)
            case .respiratoryRate: value.ifIn(Plausible.respiratoryRate)?.jsRounded(places: 1)
            default: value.ifIn(Plausible.heartRate)?.jsRounded(places: 1)
            }
        }
    }

    /// At the wrist while asleep, or else what a thermometer says.
    private func temperatures(_ run: ClosedRange<String>) async throws -> [String: Double] {
        async let body = values(.bodyTemperature, run)
        let wrist = try await source.wristTemperatures(in: interval(run, margin: Self.margin))
            .filter { Plausible.temperature.contains($0.value) }
        let byNight = Dictionary(grouping: wrist) { CalendarDay.string($0.end, in: $0.zone ?? zone) }
            .mapValues { values in (values.map(\.value).reduce(0, +) / Double(values.count)).jsRounded(places: 2) }
        return try await body.merging(byNight.filter { run.contains($0.key) }) { $1 }
    }

    // MARK: - Calendar

    private func interval(_ run: ClosedRange<String>, margin: TimeInterval = 0) -> DateInterval {
        let start = CalendarDay.date(run.lowerBound, in: zone) ?? .distantPast
        let last = CalendarDay.date(run.upperBound, in: zone) ?? start
        return DateInterval(
            start: start - margin, end: max(start, CalendarDay.adding(1, to: last, in: zone)) + margin)
    }

    private func runs(_ days: Set<String>) -> [ClosedRange<String>] {
        var result: [ClosedRange<String>] = []
        for day in days.sorted() {
            guard let date = CalendarDay.date(day, in: zone) else { continue }
            if let last = result.last,
                CalendarDay.string(CalendarDay.adding(-Self.longestGap, to: date, in: zone), in: zone) <= last.upperBound
            {
                result[result.count - 1] = last.lowerBound...day
            } else {
                result.append(day...day)
            }
        }
        return result
    }
}

extension WorkoutSample {
    /// The same sport at nearly the same time, by another app: one workout that
    /// was recorded twice, or that one app copied from the other.
    fileprivate func isTwin(of other: WorkoutSample) -> Bool {
        guard sport == other.sport, source != other.source else { return false }
        let both = min(end, other.end).timeIntervalSince(max(start, other.start))
        let longer = max(end.timeIntervalSince(start), other.end.timeIntervalSince(other.start))
        return both >= 0.9 * longer
    }

    /// The one that knows more, and always the same one.
    fileprivate func isBetter(than other: WorkoutSample) -> Bool {
        func score(_ workout: WorkoutSample) -> (Int, Int, String) {
            (workout.avgHeartRate == nil ? 0 : 1, workout.distanceMeters == nil ? 0 : 1, workout.id.uuidString)
        }
        return score(self) > score(other)
    }
}

extension HealthSyncWorkout {
    /// Nil for a ride, and for one that cannot be real.
    init?(_ workout: WorkoutSample, zone: TimeZone) {
        let elapsed = workout.end.timeIntervalSince(workout.start)
        guard let sport = workout.sport, elapsed > 0, Plausible.workoutSeconds.contains(elapsed) else { return nil }
        let zone = workout.zone ?? zone
        let active = workout.activeSeconds
        let km = workout.distanceMeters.map { ($0 / 1000).jsRounded(places: 3) }
        self.init(
            id: workout.id.uuidString, sport: sport, date: CalendarDay.string(workout.start, in: zone),
            startTime: ClockTime.string(workout.start, in: zone),
            durationSeconds: (active > 0 ? min(active, elapsed) : elapsed).jsRounded,
            elapsedSeconds: elapsed.jsRounded,
            distanceKm: km.flatMap { $0 > 0 ? $0.ifIn(Plausible.distanceKm) : nil },
            avgHeartRate: workout.avgHeartRate?.ifIn(Plausible.heartRate)?.jsRounded,
            maxHeartRate: workout.maxHeartRate?.ifIn(Plausible.heartRate)?.jsRounded)
    }
}
