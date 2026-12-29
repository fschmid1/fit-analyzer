import FitAPI
import Foundation
import Testing

@testable import FitHealth

struct HealthDaysTests {
    private let health = FakeHealth()
    private var days: HealthDays { HealthDays(source: health, zone: berlin) }

    @Test func aDayHoldsWhatAppleHealthKnows() async throws {
        await health.add(slept("2026-12-28 23:00", "2026-12-29 07:00"))
        await health.add(.heartRate, 90, at("2026-12-28 22:00"))
        await health.add(.heartRate, 50, at("2026-12-29 01:00"))
        await health.add(.heartRate, 45, at("2026-12-29 02:00"))
        await health.add(.heartRate, 58, at("2026-12-29 07:10"))
        await health.add(.heartRate, 55, at("2026-12-29 07:20"))
        await health.add(.heartRate, 40, at("2026-12-29 07:40"))
        await health.add(.restingHeartRate, 52, at("2026-12-29 00:00"))
        await health.add(.hrv, 60, at("2026-12-29 03:00"))
        await health.add(.hrv, 71.111, at("2026-12-29 23:59"))
        await health.add(.respiratoryRate, 14.26, at("2026-12-29 03:00"))
        await health.add(.spo2, 0.97, at("2026-12-29 03:00"))
        await health.add(.weight, 71.2, at("2026-12-29 21:00"))
        await health.add(.weight, 70.4, at("2026-12-29 08:00"))
        await health.add(.bodyTemperature, 36.6, at("2026-12-29 08:00"))
        await health.addWrist(NightlyValue(end: at("2026-12-29 07:00"), value: 35.123))

        let day = try #require(try await days.days(["2026-12-29"]).first)
        #expect(day.sleep?.durationMinutes == 480)
        #expect(day.sleepHeartRate == 47.5)
        #expect(day.morningHeartRate == 55)
        #expect(day.restingHeartRate == 52)
        #expect(day.hrvMs == 65.6)
        #expect(day.respiratoryRate == 14.3)
        #expect(day.spo2 == 97)
        #expect(day.weightKg == 71.2)
        #expect(day.temperatureC == 35.12)
    }

    @Test func daysWithoutDataAreLeftOut() async throws {
        await health.add(.bodyTemperature, 36.6, at("2026-12-20 08:00"))
        await health.add(.weight, 0, at("2026-12-21 08:00"))
        let found = try await days.days(["2026-12-01", "2026-12-20", "2026-12-21", "2026-12-29"])
        #expect(found == [HealthSyncDay(date: "2026-12-20", temperatureC: 36.6)])
    }

    @Test func workoutsWithoutRidesAndPauses() async throws {
        let id = UUID()
        await health.add(
            WorkoutSample(
                id: id, sport: .run, start: at("2026-12-29 06:05"), end: at("2026-12-29 07:05"), activeSeconds: 3000,
                distanceMeters: 10_004.4, avgHeartRate: 150.6, maxHeartRate: 171))
        await health.add(
            WorkoutSample(
                id: UUID(), sport: nil, start: at("2026-12-29 10:00"), end: at("2026-12-29 11:00"), activeSeconds: 3600))
        await health.add(
            WorkoutSample(
                id: UUID(), sport: .yoga, start: at("2026-12-29 12:00"), end: at("2026-12-29 12:30"), activeSeconds: 0,
                zone: TimeZone(identifier: "Asia/Tokyo")))
        let workouts = try await days.workouts(["2026-12-29"])
        #expect(workouts.count == 2)
        #expect(
            workouts.first
                == HealthSyncWorkout(
                    id: id.uuidString, sport: .run, date: "2026-12-29", startTime: "06:05", durationSeconds: 3000,
                    elapsedSeconds: 3600, distanceKm: 10.004, avgHeartRate: 151, maxHeartRate: 171))
        #expect(workouts.last?.startTime == "20:00")
        #expect(workouts.last?.durationSeconds == 1800)
        #expect(workouts.last?.distanceKm == nil)
    }
}
