import FitAPI
import Foundation
import Testing

@testable import FitCore

/// What the web app's functions answer; written by apps/web/src/lib/iosPlan.test.ts.
struct PlanFixture: Decodable {
    struct Day: Decodable {
        struct Week: Decodable { let key, start, end: String }
        let day, plus45, minus3, isoWeek: String
        let index: Int
        let week: Week
    }
    struct Target: Decodable {
        let target: WorkoutTarget
        let label: String
        let watts: [String?]
    }
    struct Workout: Decodable {
        let steps: [WorkoutStepItem]
        let minutes: Double
    }
    struct Minutes: Decodable {
        let value: Double
        let text: String
    }
    struct Draft: Decodable {
        let checkin: CoachCheckin
        let text: String
    }

    let days: [Day]
    let ftps: [Double?]
    let targets: [Target]
    let workouts: [Workout]
    let minutes: [Minutes]
    let drafts: [Draft]

    static func load() throws -> PlanFixture {
        let url = try #require(
            Bundle.module.url(forResource: "plan", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(PlanFixture.self, from: Data(contentsOf: url))
    }
}

private func workout(
    _ id: String, _ date: String, minutes: Double = 60, steps: [WorkoutStepItem] = []
) -> PlanWorkout {
    PlanWorkout(
        id: id, date: date, startTime: "17:00", durationMinutes: minutes, focus: "Endurance", edited: false,
        sport: .ride, steps: steps, target: .intervalsIcu)
}

private func step(_ kind: WorkoutStepKind, _ minutes: Double) -> WorkoutStep {
    WorkoutStep(kind: kind, durationMinutes: minutes)
}

@Suite struct PlanTests {
    @Test func calendarMathsEqualsTheWebApp() throws {
        for expected in try PlanFixture.load().days {
            #expect(PlanDay.adding(45, to: expected.day) == expected.plus45)
            #expect(PlanDay.adding(-3, to: expected.day) == expected.minus3)
            #expect(PlanDay.mondayIndex(expected.day) == expected.index)
            #expect(PlanDay.isoWeek(expected.day) == expected.isoWeek)
            let week = PlanWeek(containing: expected.day)
            #expect([week.key, week.start, week.end] == [expected.week.key, expected.week.start, expected.week.end])
        }
    }

    @Test func targetsReadLikeInTheWebApp() throws {
        let fixture = try PlanFixture.load()
        for expected in fixture.targets {
            #expect(expected.target.label == expected.label)
            #expect(fixture.ftps.map { expected.target.watts(ftp: $0) } == expected.watts)
        }
        for expected in fixture.workouts { #expect(expected.steps.totalMinutes == expected.minutes) }
        for expected in fixture.minutes { #expect(formatMinutes(expected.value) == expected.text) }
    }

    @Test func groupsWorkoutsIntoWeeks() {
        let weeks = PlanWeek.group([
            workout("c", "2027-01-04"), workout("a", "2026-12-29", minutes: 90), workout("b", "2027-01-03"),
        ])
        #expect(weeks.map(\.key) == ["2026-W53", "2027-W01"])
        #expect(weeks[0].workouts.map(\.id) == ["a", "b"])
        #expect(weeks[0].minutes == 150)
        #expect(weeks[0].days.first == "2026-12-28" && weeks[0].days.last == "2027-01-03")
        #expect(weeks[0].workouts(on: "2027-01-03").map(\.id) == ["b"])
    }

    @Test func showsTheChosenThenTheCurrentThenTheFirstWeek() {
        let weeks = PlanWeek.group([workout("a", "2026-12-29"), workout("b", "2027-01-05")])
        #expect(weeks.shown(selected: "2026-W53", today: "2027-01-05")?.key == "2026-W53")
        #expect(weeks.shown(selected: "2020-W01", today: "2027-01-05")?.key == "2027-W01")
        #expect(weeks.shown(selected: nil, today: "2027-03-01")?.key == "2026-W53")
        #expect(weeks.shown(selected: nil, today: nil)?.key == "2026-W53")
        #expect([PlanWeek]().shown(selected: nil, today: "2027-01-05") == nil)
    }

    @Test func countsThePlan() {
        let steps = [WorkoutStepItem.step(step(.interval, 5))]
        let stats = PlanStats([
            workout("a", "2026-12-29", minutes: 60, steps: steps), workout("b", "2026-12-29", minutes: 45),
            workout("c", "2026-12-31", minutes: 90, steps: steps),
        ])
        #expect(stats.sessions == 3 && stats.minutes == 195 && stats.averageMinutes == 65)
        #expect(stats.structured == 2 && stats.structuredPercent == 67 && stats.activeDays == 2)
        #expect(PlanStats([]).averageMinutes == 0)
    }

    @Test func writesRepeatsOut() {
        let set = WorkoutRepeat(repeat: 2, steps: [step(.interval, 8), step(.recovery, 4)])
        let segments = [WorkoutStepItem.step(step(.warmup, 10)), .repeat(set)].segments()
        #expect(segments.map(\.start) == [0, 10, 18, 22, 30])
        #expect(segments.last?.end == 34)
        #expect(segments.segment(at: 18)?.step.kind == .recovery)
        #expect(segments.segment(at: 34) == nil)
    }

    @Test func drawsLongSetsWithFewerCopies() {
        let items = [WorkoutStepItem.repeat(WorkoutRepeat(repeat: 20, steps: [step(.interval, 0.5), step(.free, 1)]))]
        let segments = items.segments(maxCopies: 10)
        #expect(segments.count == 20)
        #expect(segments[0].minutes == 1 && segments.last?.end == 30)
    }

    @Test func describesAStep() {
        let target = WorkoutTarget(metric: .power, pct: 100, range: WorkoutTargetRange(low: 95, high: 105))
        let step = WorkoutStep(kind: .interval, durationMinutes: 8, target: target)
        #expect(step.summary(ftp: 260) == "8 min @ 95–105% FTP (247–273 W)")
        #expect(step.summary(ftp: nil) == "8 min @ 95–105% FTP")
        let free = WorkoutStep(kind: .free, durationMinutes: 2.5, note: "spin easy")
        #expect(free.summary(ftp: 260) == "2.5 min, Free, spin easy")
    }
}
