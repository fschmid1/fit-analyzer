import FitAPI
import FitCore
import Foundation
import Testing

struct TodaysWorkoutsTests {
    private func workout(_ date: String, _ time: String, _ focus: String) -> PlanWorkout {
        PlanWorkout(
            id: date + time, date: date, startTime: time, durationMinutes: 75, focus: focus, edited: false, sport: .ride,
            steps: [], target: .google)
    }

    private func plan(_ workouts: [PlanWorkout], connected: Bool = true) -> TrainingPlanResponse {
        TrainingPlanResponse(
            connected: connected, timezone: "Pacific/Auckland", workouts: workouts, today: "2026-12-29", targets: [])
    }

    private let english = Locale(identifier: "en_US")

    @Test func namesEveryWorkoutOfToday() {
        let today = TodaysWorkouts(
            plan([workout("2026-12-29", "18:00", "Core"), workout("2026-12-29", "09:00", "Threshold")]))
        #expect(today.text(locale: english) == "Today: Threshold at 09:00, 1h 15m; Core at 18:00, 1h 15m.")
    }

    @Test func aFreeDayNamesTheNextWorkout() {
        let today = TodaysWorkouts(plan([workout("2026-12-28", "09:00", "Old"), workout("2026-12-31", "09:00", "Sweet spot")]))
        #expect(
            today.text(locale: english) == "Nothing is planned for today. Next is Sweet spot on Thursday, December 31.")
        #expect(TodaysWorkouts(plan([])).text() == "Nothing is planned for today.")
        #expect(TodaysWorkouts(plan([], connected: false)).text().contains("not connected"))
    }

    @Test func aSavedPlanKnowsThatADayHasPassed() throws {
        // Still the 29th in Europe, but not where the athlete trains.
        let now = try Date("2026-12-29T12:00:00Z", strategy: .iso8601)
        let saved = plan([workout("2026-12-29", "09:00", "Old"), workout("2026-12-30", "09:00", "New")])
        #expect(TodaysWorkouts(saved, isSaved: true, now: now).workouts.map(\.focus) == ["New"])
        #expect(TodaysWorkouts(saved, now: now).workouts.map(\.focus) == ["Old"])
    }
}
