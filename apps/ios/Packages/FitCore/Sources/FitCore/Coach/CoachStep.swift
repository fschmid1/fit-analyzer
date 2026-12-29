import FitAPI

extension CoachReply {
    /// What the coach is doing now, in plain words.
    public var step: String {
        if let tool = runningTools.last(where: { !UIToolCall.silentToolNames.contains($0.name) }) {
            return Self.step(of: tool.name)
        }
        return text.allSatisfy(\.isWhitespace) ? "Thinking" : "Writing"
    }

    private static func step(of tool: String) -> String {
        switch tool {
        case "activity_lookup": "Looking through your activities"
        case "analyze_intervals": "Checking the intervals"
        case "cardiac_drift": "Checking your heart rate drift"
        case "compare_activities": "Comparing rides"
        case "event_countdown": "Counting down to your event"
        case "health_data": "Looking at your health data"
        case "highlight_chart": "Marking the chart"
        case "power_curve": "Working out your power curve"
        case "remove_planned_workouts", "sync_training_plan": "Updating your plan"
        case "ride_recommendation": "Choosing a ride for you"
        case "segment_finder": "Looking for segments"
        case "reset_zones", "set_zones": "Updating your zones"
        case "training_load": "Looking at your training load"
        case "trend_analysis": "Looking at your trends"
        case "update_profile": "Updating your profile"
        case "weather_history": "Checking the weather"
        case "web_fetch": "Reading a web page"
        case "workout_generator": "Building a workout"
        case "zone_analysis": "Looking at your zones"
        default: "Working"
        }
    }
}
