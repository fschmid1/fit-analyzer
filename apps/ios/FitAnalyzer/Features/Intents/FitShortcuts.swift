import AppIntents

/// What Siri, Spotlight, the Shortcuts app and the Action Button offer without
/// any setup.
struct FitShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: TodaysWorkoutIntent(),
            phrases: [
                "Today's workout in \(.applicationName)", "What is my workout today in \(.applicationName)",
                "What does \(.applicationName) have planned today",
            ], shortTitle: "Today's workout", systemImageName: "figure.outdoor.cycle")
        AppShortcut(
            intent: AskCoachIntent(),
            phrases: [
                "Ask coach in \(.applicationName)", "Ask my \(.applicationName) coach",
                "Start a chat in \(.applicationName)",
            ], shortTitle: "Ask coach", systemImageName: "bubble.left.and.text.bubble.right")
        AppShortcut(
            intent: LogNoteIntent(),
            phrases: [
                "Log a training note in \(.applicationName)", "Add a training note to \(.applicationName)",
            ], shortTitle: "Log a training note", systemImageName: "square.and.pencil")
        AppShortcut(
            intent: OpenPlaceIntent(), phrases: ["Open a place in \(.applicationName)"], shortTitle: "Open a place",
            systemImageName: "arrow.up.forward.app")
    }
}
