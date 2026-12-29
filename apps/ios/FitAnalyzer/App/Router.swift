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
/// sign-in or during a cold start is still the place shown afterwards.
@MainActor @Observable
final class Router {
    var tab = AppTab.activities
    /// The day the plan tab shows, or nil for the coming plan.
    var planDate: String?
    /// Text for the composer of a new chat. The coach tab takes it and opens
    /// the chat; the athlete still has to send it.
    var chatDraft: String?
    private var paths: [AppTab: [Route]] = [:]

    subscript(path tab: AppTab) -> [Route] {
        get { paths[tab] ?? [] }
        set { paths[tab] = newValue }
    }

    func open(_ link: DeepLink) {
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

    /// Opens a screen on top of the current one.
    func push(_ route: Route) { paths[tab, default: []].append(route) }

    /// Opens a screen of the More tab, such as the settings something needs.
    func openMore(_ route: MoreRoute) { show(.more, [.more(route)]) }

    /// Starts a chat with the coach about `draft`.
    func discuss(_ draft: String) {
        chatDraft = draft
        show(.coach)
    }

    /// Back to the start, for a sign-out.
    func reset() {
        tab = .activities
        planDate = nil
        chatDraft = nil
        paths = [:]
    }

    private func show(_ tab: AppTab, _ path: [Route] = []) {
        self.tab = tab
        paths[tab] = path
    }
}
