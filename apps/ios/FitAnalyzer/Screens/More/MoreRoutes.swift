import FitAPI
import SwiftUI

/// The screens behind the More tab.
enum MoreRoute: Hashable {
    case stats, zones, heatmap, events, settings, integrations, appLock
    case event(StravaClubEvent)
    case setting(SettingsPage)
    case integration(Integration)
}

struct MoreDestination: View {
    let connection: AppModel.Connection
    let route: MoreRoute

    var body: some View {
        switch route {
        case .stats: StatsScreen(library: connection.library)
        case .zones: ZonesScreen(library: connection.library)
        case .heatmap: HeatmapScreen(library: connection.library)
        case .events: EventsScreen(connection: connection)
        case .event(let event): EventScreen(connection: connection, event: event)
        case .settings: SettingsScreen()
        case .setting(let page): SettingsPageScreen(connection: connection, page: page)
        case .appLock: AppLockScreen()
        case .integrations: IntegrationsScreen(library: connection.library)
        case .integration(let integration): IntegrationScreen(connection: connection, integration: integration)
        }
    }
}
