import Foundation

/// The answers of the coach setup and the first message made from them.
public struct OnboardingForm: Equatable, Sendable {
    public static let goals = [
        "Improving FTP by 20%", "Improve 5 min power efforts", "Improve endurance for long rides",
        "Improve sprint power", "Prepare for a specific event", "Lose weight while maintaining fitness",
        "General fitness improvement",
    ]
    public static let ridesOptions = ["1-2", "3-5", "5-7", "7+"]
    public static let hoursOptions = ["1-3", "3-5", "5-10", "10-15", "15+"]
    public static let strengthOptions = ["0", "1", "2", "3+"]

    public var primaryGoal = OnboardingForm.goals[0]
    public var secondaryGoal = ""
    /// YYYY-MM-DD, or empty when there is none.
    public var targetDate = ""
    public var ridesPerWeek = "3-5"
    public var hoursPerWeek = "5-10"
    public var trainingDescription = ""
    public var strengthSessions = "2"
    public var currentFtp = "200"
    public var maxHours = 12
    public var outdoorPercent = 70
    public var hrMonitor = true
    public var powerMeter = true
    public var cadence = true

    public init() {}

    /// Word for word what the web app sends.
    public var prompt: String {
        let equipment = ["road bike", "turbo trainer"] + (hrMonitor ? ["heart rate monitor"] : [])
            + (powerMeter ? ["power meter"] : [])
        let metrics = (hrMonitor ? ["heart rate"] : []) + (cadence ? ["cadence"] : [])
        let mix = trainingDescription.isEmpty
            ? "easy zone 2 rides with a couple of intervals thrown in" : trainingDescription
        let second = secondaryGoal.isEmpty ? "" : "\n- My secondary cycling goal is \(secondaryGoal.lowercased())."
        let tracked = metrics.isEmpty ? "" : "Metrics:\n- I track my rides with \(metrics.joined(separator: ", ")).\n"
        return """
            I'd like you to become my cycling coach and help me create a customised training plan. Below are details to guide you in designing a plan that fits my goals, timeline, and lifestyle:

            I'm an amateur cyclist, not a performance athlete, but I'm looking to improve.
            My time for training is limited, so I want a plan that prioritises "bang for buck" workouts—maximising results in the time I can commit.

            Format: Provide the plan as a diary with daily workouts, broken down into:
            - Indoor Workouts: Include a corresponding Zwift workout that matches the session.
            - Outdoor Rides: Keep these simple and enjoyable—no need for constant stat-checking.

            In the first two weeks, help me establish performance baselines to track progress.
            Limit tests to one per week and keep them trainer-based, as the weather isn't ideal for outdoor testing.
            Let me know how to provide weekly feedback so you can adapt the plan as we go.
            Present the training plan in a table format for easy reference.
            Include clear descriptions of each workout and its purpose (e.g., endurance, power, recovery).
            If a workout is Z2 or Z3, give me an indication of the metrics (e.g. power, heart rate or exertion level) that the workout should be done at.

            Goals:
            - My primary cycling goal is \(primaryGoal.lowercased()).\(second)
            - I want to achieve this by \(targetDate.isEmpty ? "[date to be set later]" : targetDate).

            Current Fitness Level:
            - I currently cycle \(ridesPerWeek) rides per week and a total time of \(hoursPerWeek) hours per week.
            - My training consists mainly of \(mix).
            - In addition to cycling, I also strength train about \(strengthSessions) times per week.
            - My current FTP is \(currentFtp) W.

            Limitations:
            - I can dedicate about \(maxHours) hours per week to training.
            - The equipment I have available includes \(equipment.joined(separator: ", ")) and I'd like to train at a ratio of around \(outdoorPercent)% outdoor / \(100 - outdoorPercent)% indoor if the weather allows it.

            \(tracked)
            """
    }
}
