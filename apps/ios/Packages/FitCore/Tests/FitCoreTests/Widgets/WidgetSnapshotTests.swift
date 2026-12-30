import FitAPI
import Foundation
import Testing

@testable import FitCore

private func at(_ text: String) throws -> Date { try Date(text, strategy: .iso8601) }

private func workout(_ title: String, _ start: String, _ minutes: Double = 60) -> TodayWorkout {
    TodayWorkout(id: title, title: title, sport: .ride, startTime: start, durationMinutes: minutes)
}

private func today(
    _ plan: TodayPlan, date: String = "2026-12-29", timezone: String? = "Europe/Berlin", asOf: String? = nil
) -> TodayResponse {
    TodayResponse(
        date: date, timezone: timezone, plan: plan, readiness: TodayReadiness(asOf: asOf), unreadCheckins: 1)
}

struct WidgetSnapshotTests {
    private let berlin = TimeZone(identifier: "Europe/Berlin")!
    private let british = Locale(identifier: "en_GB")

    private func timeline(_ snapshot: WidgetSnapshot, _ now: Date) throws -> WidgetTimeline {
        let data = try JSONEncoder().encode(snapshot)
        return WidgetTimeline(now: now, locale: british, timeZone: berlin) { data }
    }

    private func day(_ content: WidgetContent) throws -> WidgetDay {
        guard case .day(let day) = content else { throw CancellationError() }
        return day
    }

    @Test func theWorkoutsChangeAtMidnightInTheTrainingTimezone() throws {
        let plan = TodayPlan(status: .ready, workouts: [workout("Threshold", "17:00")], tomorrow: [workout("Easy", "09:00")])
        let updated = try at("2026-12-29T19:00:00Z")
        let entries = try timeline(WidgetSnapshot(today: today(plan), updatedAt: updated), updated).entries
        #expect(
            try entries.map(\.date) == [
                updated, at("2026-12-29T23:00:00Z"), at("2026-12-30T01:00:00Z"), at("2026-12-30T09:00:00Z"),
                at("2026-12-30T23:00:00Z"),
            ])
        let days = try entries.map { try day($0.content) }
        #expect(days[0].plan == .workout(workout("Threshold", "17:00"), others: []))
        #expect(days[0].age == nil)
        #expect(days[1].date == "2026-12-30")
        #expect(days[1].plan == .workout(workout("Easy", "09:00"), others: []))
        #expect(days[1].age == "As of Tue 20:00")
        #expect(days[4].plan == .outOfDate)
    }

    @Test func showsTheNextWorkoutOfSeveral() throws {
        let plan = TodayPlan(status: .ready, workouts: [workout("Gym", "07:00"), workout("Ride", "17:00")])
        let snapshot = WidgetSnapshot(today: today(plan), updatedAt: try at("2026-12-29T05:00:00Z"))
        func shown(_ time: String) throws -> WidgetDay.Plan {
            try day(WidgetContent(snapshot, at: at(time), locale: british, timeZone: berlin)).plan
        }
        #expect(try shown("2026-12-29T06:30:00Z") == .workout(workout("Gym", "07:00"), others: [workout("Ride", "17:00")]))
        #expect(try shown("2026-12-29T07:00:00Z") == .workout(workout("Ride", "17:00"), others: [workout("Gym", "07:00")]))
        // Whether it was done is not known, so the last one stays.
        #expect(try shown("2026-12-29T20:00:00Z") == .workout(workout("Ride", "17:00"), others: [workout("Gym", "07:00")]))
    }

    @Test func keepsTheReasonsForNoWorkoutApart() throws {
        let now = try at("2026-12-29T08:00:00Z")
        for (status, plan) in [
            (TodayPlanStatus.ready, WidgetDay.Plan.nothingPlanned), (.notConnected, .notConnected),
            (.unavailable, .unavailable), (TodayPlanStatus(rawValue: "new"), .unavailable),
        ] {
            let snapshot = WidgetSnapshot(today: today(TodayPlan(status: status)), updatedAt: now)
            #expect(try day(WidgetContent(snapshot, at: now)).plan == plan)
        }
    }

    @Test func aCalendarThatDoesNotAnswerLeavesTheKnownPlan() {
        let ready = TodayPlan(status: .ready, workouts: [workout("Ride", "17:00")])
        let shown = WidgetSnapshot(today: today(ready), updatedAt: .now)
        func kept(_ status: TodayPlanStatus, date: String = "2026-12-29") -> TodayPlan? {
            WidgetSnapshot(today: today(TodayPlan(status: status), date: date), updatedAt: .now)
                .keepingPlan(of: shown).today?.plan
        }
        #expect(kept(.unavailable) == ready)
        #expect(kept(.unavailable, date: "2026-12-30")?.status == .unavailable)
        #expect(kept(.notConnected)?.status == .notConnected)
        #expect(kept(.ready)?.workouts == [])
    }

    @Test func saysHowOldItIs() throws {
        let updated = try at("2026-12-29T07:20:00Z")
        let snapshot = WidgetSnapshot(today: today(TodayPlan(status: .ready), asOf: "2026-12-27"), updatedAt: updated)
        func day(_ time: String) throws -> WidgetDay {
            try self.day(WidgetContent(snapshot, at: at(time), locale: british, timeZone: berlin))
        }
        #expect(try day("2026-12-29T13:19:00Z").age == nil)
        #expect(try day("2026-12-29T13:20:00Z").age == "As of 08:20")
        #expect(try day("2027-01-02T13:20:00Z").age == "As of Tue 08:20")
        #expect(try day("2027-01-09T13:20:00Z").age == "As of 29 Dec")
        #expect(try day("2026-12-29T13:19:00Z").healthAge == "From Sun 27 Dec")
    }

    @Test func aClockChangeDoesNotMoveMidnight() throws {
        let plan = TodayPlan(status: .ready, workouts: [workout("Ride", "10:00")])
        let updated = try at("2026-03-29T00:30:00Z")
        let snapshot = WidgetSnapshot(today: today(plan, date: "2026-03-29"), updatedAt: updated)
        let dates = try timeline(snapshot, updated).entries.map(\.date)
        #expect(try dates.contains(at("2026-03-29T09:00:00Z")))
        #expect(try dates.contains(at("2026-03-29T22:00:00Z")))
    }

    @Test func tellsTheEmptyStatesApart() throws {
        struct Locked: Error {}
        let now = try at("2026-12-29T08:00:00Z")
        func content(_ read: () throws -> Data?) -> (WidgetContent?, Date?) {
            let timeline = WidgetTimeline(now: now, read: read)
            return (timeline.entries.first?.content, timeline.retry)
        }
        #expect(content { nil } == (.neverOpened, nil))
        #expect(content { throw Locked() } == (.unreadable(reason: Locked().localizedDescription), now + 900))
        #expect(content { Data(#"{"version":99}"#.utf8) } == (.unreadable(reason: "Written by another version"), nil))
        let signedOut = try JSONEncoder().encode(WidgetSnapshot(today: nil, updatedAt: now))
        #expect(content { signedOut } == (.signedOut, nil))
    }

    @Test func redrawsOnlyForNews() throws {
        let now = try at("2026-12-29T08:00:00Z")
        let first = WidgetSnapshot(today: today(TodayPlan(status: .ready)), updatedAt: now)
        #expect(first.isWorthShowing(after: nil))
        #expect(!WidgetSnapshot(today: first.today, updatedAt: now + 600).isWorthShowing(after: first))
        #expect(WidgetSnapshot(today: first.today, updatedAt: now + 3600).isWorthShowing(after: first))
        #expect(WidgetSnapshot(today: nil, updatedAt: now).isWorthShowing(after: first))
        let signedOut = WidgetSnapshot(today: nil, updatedAt: now)
        #expect(!WidgetSnapshot(today: nil, updatedAt: now + 9999).isWorthShowing(after: signedOut))
    }
}
