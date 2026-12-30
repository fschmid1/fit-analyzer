import BackgroundTasks
import Foundation

/// A stretch of background time iOS gave. Tests have their own.
@MainActor
protocol BackgroundTime: AnyObject {
    func onExpiration(_ action: @escaping @MainActor () -> Void)
    func complete(success: Bool)
}

/// Lets iOS wake the app now and then to bring its features up to date.
enum BackgroundRefresh {
    /// Must match BGTaskSchedulerPermittedIdentifiers in Info.plist.
    private static let identifier = "app.fitanalyzer.ios.refresh"

    /// Has to run before the app finishes launching.
    @MainActor
    static func register() {
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            // The queue above is the main one.
            nonisolated(unsafe) let task = task
            MainActor.assumeIsolated {
                // First, because iOS may end the app during the work.
                schedule()
                run(SystemTime(task), of: .shared)
            }
        }
        UserDefaults.standard.set(registered, forKey: LogKey.refreshRegistered)
    }

    /// Asks for the next run. iOS keeps one request, so asking again replaces it.
    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = .now + 15 * 60
        do {
            try BGTaskScheduler.shared.submit(request)
            UserDefaults.standard.removeObject(forKey: LogKey.refreshProblem)
        } catch {
            EventLog.record("not scheduled, \(describe(error))", key: LogKey.refreshProblem)
        }
    }

    /// Nothing is left to bring up to date.
    static func cancel() { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier) }

    static func isScheduled() async -> Bool {
        await BGTaskScheduler.shared.pendingTaskRequests().contains { $0.identifier == identifier }
    }

    /// Completes the time exactly once, also when iOS takes it back while the
    /// work does not react to being cancelled. `cancelNext` is for tests.
    @MainActor @discardableResult
    static func run(
        _ time: some BackgroundTime, of app: AppModel, defaults: UserDefaults = .standard,
        cancelNext: @escaping () -> Void = BackgroundRefresh.cancel
    ) -> Task<Void, Never> {
        let start = ContinuousClock.now
        var isOver = false
        func finish(_ outcome: String, success: Bool) {
            guard !isOver else { return }
            isOver = true
            let seconds = (ContinuousClock.now - start).formatted(.units(allowed: [.seconds], fractionalPart: .show(length: 1)))
            EventLog.record("\(outcome) after \(seconds)", key: LogKey.refreshLastRun, defaults: defaults)
            time.complete(success: success)
        }
        // Stays when the app is ended before the run is over.
        EventLog.record("started, did not finish", key: LogKey.refreshLastRun, defaults: defaults)
        let work = Task {
            await app.start()
            switch app.state {
            case .signedIn:
                await app.updateFeatures(.background)
                finish("finished", success: true)
            case .starting:
                // The next run tries again.
                finish("could not start", success: false)
            case .signedOut:
                cancelNext()
                finish("not signed in", success: true)
            case .expired:
                finish("not signed in", success: true)
            }
        }
        time.onExpiration {
            work.cancel()
            finish("iOS ended the time", success: false)
        }
        return work
    }
}

@MainActor
private final class SystemTime: BackgroundTime {
    private let task: BGTask

    init(_ task: BGTask) { self.task = task }

    func onExpiration(_ action: @escaping @MainActor () -> Void) {
        // iOS suspends the app when the handler returns, so nothing may be left for later.
        task.expirationHandler = {
            if Thread.isMainThread {
                MainActor.assumeIsolated(action)
            } else {
                DispatchQueue.main.sync { MainActor.assumeIsolated(action) }
            }
        }
    }

    func complete(success: Bool) { task.setTaskCompleted(success: success) }
}

/// The same run without iOS, for Diagnostics and the simulator, where iOS never wakes an app.
@MainActor
final class ForegroundTime: BackgroundTime {
    func onExpiration(_ action: @escaping @MainActor () -> Void) {}
    func complete(success: Bool) {}
}
