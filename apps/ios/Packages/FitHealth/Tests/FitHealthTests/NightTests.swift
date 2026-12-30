import FitAPI
import FitCore
import Foundation
import Testing

@testable import FitHealth

let berlin = TimeZone(identifier: "Europe/Berlin")!

/// An instant as a clock in `zone` shows it, "2026-12-29 07:00".
func at(_ text: String, _ zone: TimeZone = berlin) -> Date {
    let parts = text.split(separator: " ")
    let time = parts[1].split(separator: ":").compactMap { Int($0) }
    return CalendarDay.calendar(in: zone).date(
        bySettingHour: time[0], minute: time[1], second: 0, of: CalendarDay.date(String(parts[0]), in: zone)!)!
}

func slept(
    _ start: String, _ end: String, _ stage: SleepSample.Stage = .asleep, by source: String = "watch",
    in zone: TimeZone = berlin, noted: Bool = false
) -> SleepSample {
    SleepSample(start: at(start, zone), end: at(end, zone), stage: stage, source: source, zone: noted ? zone : nil)
}

struct NightTests {
    private func nights(_ samples: [SleepSample]) -> [String: Night] { Night.byDay(samples, zone: berlin) }

    @Test func aNightBelongsToTheDayItEndedOn() throws {
        let nights = nights([
            slept("2026-12-28 23:00", "2026-12-29 01:00", .core), slept("2026-12-29 01:00", "2026-12-29 02:00", .deep),
            slept("2026-12-29 02:00", "2026-12-29 02:30", .awake), slept("2026-12-29 02:30", "2026-12-29 07:00", .rem),
        ])
        #expect(Array(nights.keys) == ["2026-12-29"])
        let sleep = try #require(nights["2026-12-29"]?.sleep)
        #expect(sleep.durationMinutes == 450)
        #expect(sleep.inBedMinutes == 480)
        #expect(sleep.stages == SleepStages(awakeMinutes: 30, lightMinutes: 120, deepMinutes: 60, remMinutes: 270))
        #expect(sleep.start.date == at("2026-12-28 23:00"))
        #expect(sleep.end.date == at("2026-12-29 07:00"))
    }

    @Test func overlappingSourcesCountOnce() throws {
        let nights = nights([
            slept("2026-12-28 23:00", "2026-12-29 03:00", .core), slept("2026-12-29 03:00", "2026-12-29 04:00", .awake),
            // Ends early, as if the battery had run out.
            slept("2026-12-29 04:00", "2026-12-29 05:00", .deep),
            slept("2026-12-28 23:00", "2026-12-29 07:00", .asleep, by: "app"),
            slept("2026-12-28 22:30", "2026-12-29 07:30", .inBed, by: "phone"),
        ])
        let sleep = try #require(nights["2026-12-29"]?.sleep)
        // The Watch knows of the hour awake; the app fills the end.
        #expect(sleep.durationMinutes == 420)
        #expect(sleep.stages == SleepStages(awakeMinutes: 60, lightMinutes: 240, deepMinutes: 60, remMinutes: 0))
        #expect(sleep.inBedMinutes == 540)
    }

    @Test func aPlainSampleOverTheStagesAddsNothing() throws {
        let sleep = try #require(
            nights([
                slept("2026-12-28 23:00", "2026-12-29 07:00"), slept("2026-12-28 23:00", "2026-12-29 03:00", .core),
                slept("2026-12-29 03:00", "2026-12-29 03:30", .awake), slept("2026-12-29 03:30", "2026-12-29 07:00", .rem),
            ])["2026-12-29"]?.sleep)
        #expect(sleep.durationMinutes == 450)
    }

    @Test func aNightInPiecesIsOne() throws {
        let nights = nights([
            slept("2026-12-28 22:00", "2026-12-28 23:40"), slept("2026-12-29 01:00", "2026-12-29 06:00"),
        ])
        #expect(Array(nights.keys) == ["2026-12-29"])
        #expect(nights["2026-12-29"]?.sleep.durationMinutes == 400)
        // Nobody recorded the time in bed.
        #expect(nights["2026-12-29"]?.sleep.inBedMinutes == nil)
        #expect(nights["2026-12-29"]?.asleep.count == 2)
    }

    @Test func napsAreNoNights() {
        let nights = nights([
            slept("2026-12-28 23:00", "2026-12-29 07:00"), slept("2026-12-29 14:00", "2026-12-29 15:00"),
            slept("2026-12-30 14:00", "2026-12-30 15:00"),
            // After a night shift.
            slept("2026-12-31 09:30", "2026-12-31 16:00"),
        ])
        #expect(nights["2026-12-29"]?.end == at("2026-12-29 07:00"))
        #expect(nights["2026-12-30"] == nil)
        #expect(nights["2026-12-31"]?.sleep.durationMinutes == 390)
    }

    @Test func beingInBedIsNotSleep() {
        #expect(nights([slept("2026-12-28 23:00", "2026-12-29 07:00", .inBed)]).isEmpty)
    }

    @Test func clockChangesCountRealTime() {
        let nights = nights([
            slept("2026-03-28 23:00", "2026-03-29 07:00"), slept("2026-10-24 23:00", "2026-10-25 07:00"),
        ])
        #expect(nights["2026-03-29"]?.sleep.durationMinutes == 420)
        #expect(nights["2026-10-25"]?.sleep.durationMinutes == 540)
    }

    @Test func aNightAbroadKeepsItsDayBackHome() {
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        let abroad = nights([slept("2026-12-28 23:00", "2026-12-29 07:00", in: tokyo, noted: true)])
        #expect(Array(abroad.keys) == ["2026-12-29"])
        // 23:00 on the 28th in Berlin.
        let unknown = nights([slept("2026-12-28 23:00", "2026-12-29 07:00", in: tokyo)])
        #expect(Array(unknown.keys) == ["2026-12-28"])
    }
}
