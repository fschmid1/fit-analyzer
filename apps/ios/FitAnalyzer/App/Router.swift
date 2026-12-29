import Observation

enum AppTab: Hashable, CaseIterable {
    case activities, plan, coach, inbox, more
}

/// A screen pushed inside a tab.
enum Route: Hashable {
    case activity(String)
    case thread(String)
    case checkin(String)
    case diagnostics
}

/// Where the user is. It outlives the views, so a link that arrives before
/// sign-in or during a cold start is still the place shown afterwards.
@MainActor @Observable
final class Router {
    var tab = AppTab.activities
    /// The day the plan tab shows, or nil for the coming plan.
    var planDate: String?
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

    /// Back to the start, for a sign-out.
    func reset() {
        tab = .activities
        planDate = nil
        paths = [:]
    }

    private func show(_ tab: AppTab, _ path: [Route] = []) {
        self.tab = tab
        paths[tab] = path
    }
}
