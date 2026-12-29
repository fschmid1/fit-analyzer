import BackgroundTasks
import Foundation

enum BackgroundRefresh {
    /// Must match BGTaskSchedulerPermittedIdentifiers in Info.plist.
    private static let identifier = "app.fitanalyzer.ios.refresh"

    /// Has to run before the app finishes launching.
    static func register() {
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { task in
            EventLog.record("ran", key: LogKey.refreshLastRun)
            _ = try? submit()
            task.setTaskCompleted(success: true)
        }
        UserDefaults.standard.set(registered, forKey: LogKey.refreshRegistered)
    }

    static func schedule() async throws -> String {
        guard UserDefaults.standard.bool(forKey: LogKey.refreshRegistered) else {
            throw ProbeError("BGTaskScheduler refused to register \(identifier)")
        }
        try submit()
        let pending = await BGTaskScheduler.shared.pendingTaskRequests().map(\.identifier)
        guard pending.contains(identifier) else {
            throw ProbeError("Submitted, but iOS lists no pending request")
        }
        return "Scheduled, at the earliest in 15 minutes. Now wait for a run in the log below."
    }

    private static func submit() throws {
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = .now + 15 * 60
        try BGTaskScheduler.shared.submit(request)
    }
}
