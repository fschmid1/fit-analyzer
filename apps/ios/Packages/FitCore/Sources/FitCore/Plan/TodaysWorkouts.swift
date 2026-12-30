import FitAPI
import Foundation

/// What the plan says about today, for a short answer.
public struct TodaysWorkouts: Hashable, Sendable {
    public let today: String
    public let workouts: [PlanWorkout]
    /// The first workout after today.
    public let next: PlanWorkout?
    public let isConnected: Bool

    /// - Parameter isSaved: The plan is an old one from the cache. Its own today
    ///   is then the day it was loaded.
    public init(_ plan: TrainingPlanResponse, isSaved: Bool = false, now: Date = .now) {
        let zone = plan.timezone.flatMap(TimeZone.init(identifier:)) ?? .current
        let today = (isSaved ? nil : plan.today) ?? CalendarDay.string(now, in: zone)
        let ordered = plan.workouts.sorted { ($0.date, $0.startTime) < ($1.date, $1.startTime) }
        self.today = today
        workouts = ordered.filter { $0.date == today }
        next = ordered.first { $0.date > today }
        isConnected = plan.connected
    }

    /// One or two sentences to read out.
    public func text(locale: Locale = .current) -> String {
        if !isConnected { return "Your training plan is not connected to a calendar." }
        if workouts.isEmpty {
            guard let next else { return "Nothing is planned for today." }
            let day = PlanDay.formatted(next.date, .dateTime.weekday(.wide).month(.wide).day(), locale)
            return "Nothing is planned for today. Next is \(next.focus) on \(day)."
        }
        let list = workouts.map { "\($0.focus) at \($0.startTime), \(formatMinutes($0.durationMinutes))" }
        return "Today: \(list.joined(separator: "; "))."
    }
}
