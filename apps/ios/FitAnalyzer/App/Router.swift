import FitAPI
import Observation

enum AppTab: Hashable, CaseIterable {
    case activities, plan, coach, inbox, more
}

/// A screen pushed inside a tab.
enum Route: Hashable {
    case activity(String)
    case thread(String)
    case checkin(String)
    case workout(PlanWorkout)
    case trainingState
    case more(MoreRoute)
    case diagnostics
}

/// Where the user is. It outlives the views, so a link that arrives before
/// sign-in or during a cold start is still the place shown afterwards. Every
/// account gets a new one, so what still runs for the last one moves nobody.
@MainActor @Observable
final class Router {
    var tab = AppTab.activities
    /// The day the plan tab shows, or nil for the coming plan.
    var planDate: String?
    /// Text for the composer of a new chat. The coach tab takes it and opens
    /// the chat; the athlete still has to send it.
    var chatDraft: String?
    @ObservationIgnored private let lock: AppLock
    private var paths: [AppTab: [Route]] = [:]

    init(lock: AppLock = .shared) { self.lock = lock }

    subscript(path tab: AppTab) -> [Route] {
        get { paths[tab] ?? [] }
        set { paths[tab] = newValue }
    }

    /// Behind the app lock, the link waits: opening a check-in marks it read.
    func open(_ link: DeepLink) { lock.whenUnlocked { self.go(to: link) } }

    private func go(to link: DeepLink) {
        switch link {
        case .activities: show(.activities)
        case .activity(let id): show(.activities, [.activity(id)])
        case .plan(let date):
            planDate = date
            show(.plan)
        case .coach: show(.coach)
        case .thread(let id): show(.coach, [.thread(id)])
        case .inbox: show(.inbox)
        case .checkin(let id): show(.inbox, [.checkin(id)])
        case .more: show(.more)
        }
    }

    /// Whether this check-in is what the athlete looks at.
    func isShowing(checkin id: String) -> Bool {
        !lock.isLocked && tab == .inbox && paths[.inbox]?.last == .checkin(id)
    }

    /// Opens a screen on top of the current one.
    func push(_ route: Route) { paths[tab, default: []].append(route) }

    /// Opens a screen of the More tab, such as the settings something needs.
    func openMore(_ route: MoreRoute) { show(.more, [.more(route)]) }

    /// Starts a chat with the coach about `draft`.
    func discuss(_ draft: String) {
        chatDraft = draft
        show(.coach)
    }

    private func show(_ tab: AppTab, _ path: [Route] = []) {
        self.tab = tab
        paths[tab] = path
    }
}
