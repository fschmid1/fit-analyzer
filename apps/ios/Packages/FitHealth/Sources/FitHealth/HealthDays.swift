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
    /// sent. For deleted samples, which do not say when they were taken.
    func changed(_ kind: HealthKind, in range: ClosedRange<String>, sent: [String: HealthSyncDay]) async throws -> Set<String> {
        func differing<Value: Equatable>(_ now: [String: Value], _ before: (HealthSyncDay) -> Value?) -> Set<String> {
            Set(now.keys).union(sent.keys).filter { day in
                range.contains(day) && now[day] != sent[day].flatMap(before)
            }
        }
        switch kind {
        case .sleep: return differing(try await nights(range).mapValues(\.sleep), \.sleep)
        case .wristTemperature, .bodyTemperature: return differing(try await temperatures(range), \.temperatureC)
        case .restingHeartRate: return differing(try await values(kind, range), \.restingHeartRate)
        case .hrv: return differing(try await values(kind, range), \.hrvMs)
        case .respiratoryRate: return differing(try await values(kind, range), \.respiratoryRate)
        case .spo2: return differing(try await values(kind, range), \.spo2)
        case .weight: return differing(try await values(kind, range), \.weightKg)
        case .workouts, .heartRate: return []
        }
    }

    /// Those that started on one of the days, without rides.
    func workouts(_ days: Set<String>) async throws -> [HealthSyncWorkout] {
        var result: [HealthSyncWorkout] = []
        for run in runs(days) {
            for workout in try await source.workouts(in: interval(run))
            where days.contains(CalendarDay.string(workout.start, in: zone)) {
                if let workout = HealthSyncWorkout(workout, zone: zone) { result.append(workout) }
            }
        }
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
            result[night.day] = (try await sleep?.jsRounded(places: 1), try await morning?.jsRounded(places: 1))
        }
        return result
    }

    private func values(_ kind: HealthKind, _ run: ClosedRange<String>) async throws -> [String: Double] {
        try await source.dailyValues(of: kind, in: interval(run), zone: zone).compactMapValues { value in
            guard value > 0 else { return nil }
            switch kind {
            case .spo2: return (value * 100).jsRounded(places: 1)
            case .weight, .bodyTemperature: return value.jsRounded(places: 2)
            default: return value.jsRounded(places: 1)
            }
        }
    }

    /// At the wrist while asleep, or else what a thermometer says.
    private func temperatures(_ run: ClosedRange<String>) async throws -> [String: Double] {
        async let body = values(.bodyTemperature, run)
        let wrist = try await source.wristTemperatures(in: interval(run, margin: Self.margin))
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

extension HealthSyncWorkout {
    /// Nil for a ride, and for one without a length.
    init?(_ workout: WorkoutSample, zone: TimeZone) {
        let elapsed = workout.end.timeIntervalSince(workout.start)
        guard let sport = workout.sport, elapsed > 0 else { return nil }
        let zone = workout.zone ?? zone
        let active = workout.activeSeconds
        self.init(
            id: workout.id.uuidString, sport: sport, date: CalendarDay.string(workout.start, in: zone),
            startTime: ClockTime.string(workout.start, in: zone),
            durationSeconds: (active > 0 ? min(active, elapsed) : elapsed).jsRounded, elapsedSeconds: elapsed.jsRounded,
            distanceKm: workout.distanceMeters.flatMap { $0 > 0 ? ($0 / 1000).jsRounded(places: 3) : nil },
            avgHeartRate: workout.avgHeartRate?.jsRounded, maxHeartRate: workout.maxHeartRate?.jsRounded)
    }
}
